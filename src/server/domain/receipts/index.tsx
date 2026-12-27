import 'server-only';
import { renderToBuffer } from '@react-pdf/renderer';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { TIME_ZONE } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { ReceiptPdf } from '@/lib/receipts/ReceiptPdf';
import { formatReceiptNumber, isReceiptEligible, RECEIPT_METHOD_LABEL, RECEIPT_METHODS, receiptPlainText, romeYear, stampLine, type ReceiptView } from '@/lib/receipts/receipt';
import type { Ctx } from '@/server/auth/context-shared';
import { can, type Permission } from '@/server/auth/permissions';
import { getDb, withTransaction, type Tx } from '@/server/db/client';
import { customers, discountsV2, editions, orderLines, ordersV2, payments, products, receiptCounters, receipts, refundsV2 } from '@/server/db/schema';
import { audit } from '@/server/domain/audit';
import { sendLoggedEmail } from '@/server/domain/email-templates/log';
import { DomainError } from '@/server/domain/errors';
import { lockOrder } from '@/server/domain/orders/shared';
import { getSettings } from '@/server/domain/settings';
import { actionEmail } from '@/server/email/send';
import { log } from '@/server/log';

// Ricevute dei contributi: ogni ordine pagato con un importo in denaro (online, cassa, pay-link,
// admin) riceve un numero progressivo per anno appena è pagato (handler di `order.paid`). Il PDF si
// crea al volo dai dati dell'ordine e si invia per email solo su richiesta: dal cliente con il suo
// link, dalla cassa a un indirizzo scritto dal cliente, dall'admin.

/** Dati dell'associazione se le Impostazioni sono vuote: gli stessi del piè di pagina del sito. */
const ISSUER_FALLBACK = {
  name: 'Pro Loco Gasperina APS',
  taxCode: '99330790793',
  address: 'Via Raffaele Milano SNC, 88060 Gasperina (CZ)',
};

export type ReceiptRef = { id: string; year: number; number: number; issuedAt: Date };

const uuid = z.uuid();
const Email = z.email('Scrivi un indirizzo email valido.').trim().toLowerCase().max(200);

async function succeededMethods(db: Tx | ReturnType<typeof getDb>, orderId: string): Promise<string[]> {
  const rows = await db
    .select({ method: payments.method })
    .from(payments)
    .where(and(eq(payments.orderId, orderId), eq(payments.status, 'succeeded')));
  return rows.map((r) => r.method);
}

/**
 * Numero di ricevuta dell'ordine: lo assegna se manca e l'ordine ne ha diritto, altrimenti null.
 * L'ordine resta bloccato (FOR UPDATE) mentre si assegna, così due richieste insieme non consumano
 * due numeri. Anno e data sono quelli del pagamento.
 */
export async function ensureReceipt(orderId: string): Promise<ReceiptRef | null> {
  const id = uuid.parse(orderId);
  const found = await getDb().select().from(receipts).where(eq(receipts.orderId, id));
  if (found[0]) return found[0];
  return withTransaction(async (tx) => {
    const { order } = await lockOrder(tx, id);
    const [again] = await tx.select().from(receipts).where(eq(receipts.orderId, id));
    if (again) return again;
    if (!isReceiptEligible(order, await succeededMethods(tx, id))) return null;
    const issuedAt = order.paidAt ?? new Date();
    const year = romeYear(issuedAt);
    const [counter] = await tx
      .insert(receiptCounters)
      .values({ year, value: 1 })
      .onConflictDoUpdate({ target: receiptCounters.year, set: { value: sql`${receiptCounters.value} + 1`, updatedAt: new Date() } })
      .returning({ value: receiptCounters.value });
    const [row] = await tx.insert(receipts).values({ orderId: id, year, number: counter.value, issuedAt }).returning();
    return row;
  });
}

/** Ricevuta pronta da mostrare o stampare: null se l'ordine non ne ha diritto. */
export async function getReceiptView(orderId: string): Promise<(ReceiptView & { orderId: string; editionSlug: string; customerEmail: string | null; totalCents: number }) | null> {
  const ref = await ensureReceipt(orderId);
  if (!ref) return null;
  const db = getDb();
  const [row] = await db
    .select({ order: ordersV2, editionTitle: editions.title, editionSlug: editions.slug, customer: { name: customers.name, email: customers.email }, discountCode: discountsV2.code })
    .from(ordersV2)
    .innerJoin(editions, eq(editions.id, ordersV2.editionId))
    .leftJoin(customers, eq(customers.id, ordersV2.customerId))
    .leftJoin(discountsV2, eq(discountsV2.id, ordersV2.discountId))
    .where(eq(ordersV2.id, orderId));
  if (!row) return null;
  const { order } = row;
  const [lineRows, methods, refundRows, general, settings] = await Promise.all([
    db.select({ line: orderLines, name: products.name }).from(orderLines).innerJoin(products, eq(products.id, orderLines.productId)).where(eq(orderLines.orderId, order.id)),
    succeededMethods(db, order.id),
    db.select({ amountCents: refundsV2.amountCents }).from(refundsV2).where(and(eq(refundsV2.orderId, order.id), eq(refundsV2.status, 'paid'))),
    getSettings('general'),
    getSettings('receipts'),
  ]);
  const refunded = refundRows.reduce((sum, r) => sum + r.amountCents, 0);
  const moneyMethods = [...new Set(methods.filter((m) => (RECEIPT_METHODS as readonly string[]).includes(m)))];

  return {
    orderId: order.id,
    editionSlug: row.editionSlug,
    customerEmail: row.customer?.email ?? null,
    totalCents: order.totalCents,
    number: formatReceiptNumber(ref.year, ref.number),
    issuedOn: new Intl.DateTimeFormat('it-IT', { timeZone: TIME_ZONE, day: '2-digit', month: '2-digit', year: 'numeric' }).format(ref.issuedAt),
    issuer: {
      name: general.association_name || ISSUER_FALLBACK.name,
      taxCode: general.association_tax_code || ISSUER_FALLBACK.taxCode,
      vatNumber: settings.association_vat_number,
      address: general.association_address || ISSUER_FALLBACK.address,
      email: general.contact_email,
    },
    title: settings.receipt_title || 'Ricevuta di contributo',
    orderCode: order.code,
    editionTitle: row.editionTitle,
    payerName: row.customer?.name?.trim() || null,
    lines: lineRows.map(({ line, name }) => ({ name, quantity: line.quantity, unitLabel: formatMoney(line.unitPriceCents), totalLabel: formatMoney(line.totalCents) })),
    discountLabel: order.discountCents > 0 ? `${row.discountCode ? `Codice ${row.discountCode}` : 'Sconto'}: −${formatMoney(order.discountCents)}` : null,
    totalLabel: formatMoney(order.totalCents),
    methods: moneyMethods.map((m) => RECEIPT_METHOD_LABEL[m] ?? m).join(', '),
    refundNote: refunded > 0 ? `Rimborsati ${formatMoney(refunded)}${refunded >= order.totalCents ? ': contributo restituito per intero' : ''}.` : null,
    legalText: settings.receipt_legal_text,
    stampText: stampLine(order.totalCents, settings.receipt_stamp_text),
  };
}

export async function renderReceiptPdf(view: ReceiptView): Promise<Buffer> {
  return renderToBuffer(<ReceiptPdf r={view} />);
}

/** Nome del file: "ricevuta-2026-0042.pdf". */
export const receiptFileName = (view: Pick<ReceiptView, 'number'>) => `ricevuta-${view.number.replace('/', '-')}.pdf`;

async function deliver(view: NonNullable<Awaited<ReturnType<typeof getReceiptView>>>, to: string, editionId: string | null): Promise<boolean> {
  const pdf = await renderReceiptPdf(view);
  const email = actionEmail({
    to,
    subject: `${view.title} n. ${view.number} · ${view.editionTitle}`,
    intro: `Grazie per il tuo contributo a ${view.editionTitle}. In allegato trovi la ricevuta n. ${view.number} di ${view.totalLabel}.`,
    outro: `${view.issuer.name} · C.F. ${view.issuer.taxCode}`,
  });
  const ok = await sendLoggedEmail(
    { ...email, text: `${email.text}\n${receiptPlainText(view)}\n`, attachments: [{ filename: receiptFileName(view), content: pdf }] },
    { templateKey: 'receipt', editionId, orderId: view.orderId },
  );
  if (!ok) log.error('Email della ricevuta non inviata', { code: view.orderCode });
  return ok;
}

async function editionIdOf(orderId: string): Promise<string | null> {
  const [o] = await getDb().select({ editionId: ordersV2.editionId }).from(ordersV2).where(eq(ordersV2.id, orderId));
  return o?.editionId ?? null;
}

export const SendReceiptInput = z.object({ orderId: uuid, email: Email.optional() });

/**
 * Invio dallo staff. Admin: `orders.resend` sull'edizione, all'email del cliente o a quella scritta.
 * Cassa: `pos.sell` sull'edizione del dispositivo, solo all'indirizzo che il cliente detta (gli ordini
 * di cassa non hanno un cliente). L'indirizzo non si salva: resta solo mascherato nel registro invii.
 */
export async function sendReceipt(ctx: Ctx, input: z.input<typeof SendReceiptInput>): Promise<{ to: string; number: string }> {
  const data = SendReceiptInput.parse(input);
  const view = await getReceiptView(data.orderId);
  if (!view) throw new DomainError('CONFLICT', { message: 'Questo ordine non ha una ricevuta: non è pagato o non ha un importo.' });
  const permission: Permission = ctx.device ? 'pos.sell' : 'orders.resend';
  if (!can(ctx, permission, { edition: view.editionSlug }) || (ctx.device && ctx.device.edition !== view.editionSlug)) throw new DomainError('FORBIDDEN');
  const to = data.email ?? view.customerEmail;
  if (!to) throw new DomainError('VALIDATION', { message: 'Scrivi l’indirizzo email a cui mandare la ricevuta.' });
  const editionId = await editionIdOf(view.orderId);
  await audit(getDb(), ctx, 'order.receipt_sent', { entityType: 'order', entityId: view.orderId, edition: view.editionSlug, after: { number: view.number } });
  if (!(await deliver(view, to, editionId))) throw new DomainError('INTERNAL', { message: 'La ricevuta non è partita. Riprova tra poco.' });
  return { to, number: view.number };
}

/** Invio chiesto dal cliente dal suo link "I miei biglietti": solo all'email dell'ordine. */
export async function sendReceiptToCustomer(orderId: string): Promise<{ number: string }> {
  const view = await getReceiptView(orderId);
  if (!view) throw new DomainError('CONFLICT', { message: 'La ricevuta non è disponibile per questo ordine.' });
  if (!view.customerEmail) throw new DomainError('VALIDATION', { message: 'L’ordine non ha un’email a cui mandare la ricevuta.' });
  await audit(getDb(), null, 'order.receipt_sent', { entityType: 'order', entityId: view.orderId, edition: view.editionSlug, after: { number: view.number, by: 'customer' } });
  if (!(await deliver(view, view.customerEmail, await editionIdOf(view.orderId)))) throw new DomainError('INTERNAL', { message: 'La ricevuta non è partita. Riprova tra poco.' });
  return { number: view.number };
}

/** Download dall'admin: chi legge gli ordini dell'edizione. */
export async function receiptPdfForAdmin(ctx: Ctx, orderId: string): Promise<{ pdf: Buffer; fileName: string }> {
  const view = await getReceiptView(uuid.parse(orderId));
  if (!view) throw new DomainError('NOT_FOUND', { message: 'Questo ordine non ha una ricevuta.' });
  if (!can(ctx, 'orders.read', { edition: view.editionSlug })) throw new DomainError('FORBIDDEN');
  return { pdf: await renderReceiptPdf(view), fileName: receiptFileName(view) };
}
