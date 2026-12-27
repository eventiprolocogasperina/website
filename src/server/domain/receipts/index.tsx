import 'server-only';
import { renderToBuffer } from '@react-pdf/renderer';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { TIME_ZONE } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { ReceiptPdf } from '@/lib/receipts/ReceiptPdf';
import {
  emptyRecipient,
  formatReceiptNumber,
  isReceiptEligible,
  RECEIPT_METHOD_LABEL,
  RECEIPT_METHODS,
  receiptPlainText,
  recipientDisplayName,
  recipientErrors,
  romeYear,
  splitFullName,
  stampLine,
  type ReceiptRecipient,
  type ReceiptView,
} from '@/lib/receipts/receipt';
import type { Ctx } from '@/server/auth/context-shared';
import { can, type Permission } from '@/server/auth/permissions';
import { getDb, withTransaction, type Tx } from '@/server/db/client';
import { customers, discountsV2, editions, orderLines, ordersV2, payments, products, receiptCounters, receipts, refundsV2 } from '@/server/db/schema';
import { audit } from '@/server/domain/audit';
import { sendLoggedEmail } from '@/server/domain/email-templates/log';
import { DomainError } from '@/server/domain/errors';
import { lockOrder } from '@/server/domain/orders/shared';
import { getSettings } from '@/server/domain/settings';
import { pdfImage } from '@/server/email/pdf-image';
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

export type ReceiptRef = typeof receipts.$inferSelect;

const uuid = z.uuid();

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
export type FullReceiptView = ReceiptView & {
  orderId: string;
  receiptId: string;
  editionSlug: string;
  editionId: string;
  customerEmail: string | null;
  totalCents: number;
  /** Destinatario salvato, oppure null se va ancora inserito. */
  recipientInput: ReceiptRecipient | null;
  /** Proposta per il modulo: il destinatario salvato o i dati del cliente dell'ordine. */
  recipientDraft: ReceiptRecipient;
};

const storedRecipient = (r: ReceiptRef): ReceiptRecipient | null =>
  r.recipientKind && r.recipientEmail
    ? {
        kind: r.recipientKind === 'entity' ? 'entity' : 'person',
        firstName: r.recipientFirstName ?? '',
        lastName: r.recipientLastName ?? '',
        company: r.recipientCompany ?? '',
        taxCode: r.recipientTaxCode ?? '',
        email: r.recipientEmail,
        address: r.recipientAddress ?? '',
      }
    : null;

export async function getReceiptView(orderId: string): Promise<FullReceiptView | null> {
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
  const recipient = storedRecipient(ref);
  const [lineRows, methods, refundRows, general, settings, logo] = await Promise.all([
    db.select({ line: orderLines, name: products.name }).from(orderLines).innerJoin(products, eq(products.id, orderLines.productId)).where(eq(orderLines.orderId, order.id)),
    succeededMethods(db, order.id),
    db.select({ amountCents: refundsV2.amountCents }).from(refundsV2).where(and(eq(refundsV2.orderId, order.id), eq(refundsV2.status, 'paid'))),
    getSettings('general'),
    getSettings('receipts'),
    pdfImage('/img/Logo_color_sm.png'),
  ]);
  const refunded = refundRows.reduce((sum, r) => sum + r.amountCents, 0);
  const moneyMethods = [...new Set(methods.filter((m) => (RECEIPT_METHODS as readonly string[]).includes(m)))];

  return {
    orderId: order.id,
    receiptId: ref.id,
    editionSlug: row.editionSlug,
    editionId: order.editionId,
    recipientInput: recipient,
    recipientDraft: recipient ?? emptyRecipient({ ...splitFullName(row.customer?.name), email: row.customer?.email ?? '' }),
    logo: logo || undefined,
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
    recipient: recipient
      ? {
          name: recipientDisplayName(recipient),
          taxCodeLabel: `${recipient.kind === 'entity' && /^\d{11}$/.test(recipient.taxCode) ? 'C.F./P.IVA' : 'C.F.'} ${recipient.taxCode}`,
          address: recipient.address.trim() || null,
          email: recipient.email,
        }
      : null,
    lines: lineRows.map(({ line, name }) => ({ name, quantity: line.quantity, unitLabel: formatMoney(line.unitPriceCents), totalLabel: formatMoney(line.totalCents) })),
    discountLabel: order.discountCents > 0 ? `${row.discountCode ? `Codice ${row.discountCode}` : 'Sconto'}: −${formatMoney(order.discountCents)}` : null,
    totalLabel: formatMoney(order.totalCents),
    methods: moneyMethods.map((m) => RECEIPT_METHOD_LABEL[m] ?? m).join(', '),
    refundNote: refunded > 0 ? `Rimborsati ${formatMoney(refunded)}${refunded >= order.totalCents ? ': contributo restituito per intero' : ''}.` : null,
    legalText: settings.receipt_legal_text,
    stampText: stampLine(order.totalCents, settings.receipt_stamp_text),
  };
}

/** Il PDF si crea solo con il destinatario inserito. */
export async function renderReceiptPdf(view: ReceiptView): Promise<Buffer> {
  if (!view.recipient) throw new DomainError('CONFLICT', { message: 'Prima di creare la ricevuta inserisci i dati del destinatario.' });
  return renderToBuffer(<ReceiptPdf r={view} />);
}

/** Nome del file: "ricevuta-2026-0042.pdf". */
export const receiptFileName = (view: Pick<ReceiptView, 'number'>) => `ricevuta-${view.number.replace('/', '-')}.pdf`;

const clean = (max: number) => z.string().trim().max(max).default('');
export const RecipientInput = z
  .object({
    kind: z.enum(['person', 'entity']),
    firstName: clean(60),
    lastName: clean(60),
    company: clean(120),
    taxCode: z.string().trim().toUpperCase().max(16).default(''),
    email: z.string().trim().toLowerCase().max(200),
    address: clean(200),
  })
  .superRefine((r, ctx) => {
    for (const [path, message] of Object.entries(recipientErrors(r))) ctx.addIssue({ code: 'custom', path: [path], message });
  })
  // Un ente non ha nome e cognome; una persona non ha denominazione né sede.
  .transform((r): ReceiptRecipient => (r.kind === 'entity' ? { ...r, firstName: '', lastName: '' } : { ...r, company: '', address: '' }));

/** Salva il destinatario sulla ricevuta. Nel registro solo il fatto, non i dati (sono personali). */
async function saveRecipient(ctx: Ctx | null, view: FullReceiptView, input: unknown): Promise<FullReceiptView> {
  const r = RecipientInput.parse(input);
  const same = view.recipientInput && JSON.stringify(view.recipientInput) === JSON.stringify(r);
  if (same) return view;
  await withTransaction(async (tx) => {
    await tx
      .update(receipts)
      .set({ recipientKind: r.kind, recipientFirstName: r.firstName || null, recipientLastName: r.lastName || null, recipientCompany: r.company || null, recipientTaxCode: r.taxCode, recipientEmail: r.email, recipientAddress: r.address || null, recipientSetAt: new Date() })
      .where(eq(receipts.id, view.receiptId));
    await audit(tx, ctx, 'order.receipt_recipient_set', { entityType: 'order', entityId: view.orderId, edition: view.editionSlug, after: { number: view.number, kind: r.kind, changed: !!view.recipientInput } });
  });
  return (await getReceiptView(view.orderId))!;
}

async function deliver(ctx: Ctx | null, view: FullReceiptView): Promise<void> {
  const to = view.recipient?.email;
  if (!to) throw new DomainError('CONFLICT', { message: 'Prima di inviare la ricevuta inserisci i dati del destinatario.' });
  const pdf = await renderReceiptPdf(view);
  const email = actionEmail({
    to,
    subject: `${view.title} n. ${view.number} · ${view.editionTitle}`,
    intro: `Grazie per il tuo contributo a ${view.editionTitle}. In allegato trovi la ricevuta n. ${view.number} di ${view.totalLabel}.`,
    outro: `${view.issuer.name} · C.F. ${view.issuer.taxCode}`,
  });
  await audit(getDb(), ctx, 'order.receipt_sent', { entityType: 'order', entityId: view.orderId, edition: view.editionSlug, after: { number: view.number, by: ctx ? 'staff' : 'customer' } });
  const ok = await sendLoggedEmail(
    { ...email, text: `${email.text}\n${receiptPlainText(view)}\n`, attachments: [{ filename: receiptFileName(view), content: pdf }] },
    { templateKey: 'receipt', editionId: view.editionId, orderId: view.orderId },
  );
  if (!ok) {
    log.error('Email della ricevuta non inviata', { code: view.orderCode });
    throw new DomainError('INTERNAL', { message: 'La ricevuta non è partita. Riprova tra poco.' });
  }
}

async function viewOrThrow(orderId: string): Promise<FullReceiptView> {
  const view = await getReceiptView(uuid.parse(orderId));
  if (!view) throw new DomainError('CONFLICT', { message: 'Questo ordine non ha una ricevuta: non è pagato o non ha un importo.' });
  return view;
}

/** Cassa: `pos.sell` sull'edizione del telefono. Admin: `orders.resend` (scrivere) o `orders.read` (solo leggere). */
function assertStaff(ctx: Ctx, view: FullReceiptView, write: boolean) {
  const permission: Permission = ctx.device ? 'pos.sell' : write ? 'orders.resend' : 'orders.read';
  if (!can(ctx, permission, { edition: view.editionSlug }) || (ctx.device && ctx.device.edition !== view.editionSlug)) throw new DomainError('FORBIDDEN');
}

export type ReceiptSummary = { number: string; recipient: ReceiptRecipient | null; draft: ReceiptRecipient };
const summary = (v: FullReceiptView): ReceiptSummary => ({ number: v.number, recipient: v.recipientInput, draft: v.recipientDraft });

/** Dati per il modulo del destinatario (staff). */
export async function getReceiptForStaff(ctx: Ctx, orderId: string): Promise<ReceiptSummary> {
  const view = await viewOrThrow(orderId);
  assertStaff(ctx, view, false);
  return summary(view);
}

export const IssueReceiptInput = z.object({ orderId: uuid, recipient: z.unknown(), send: z.boolean().default(false) });

/**
 * Staff (cassa o admin): salva o conferma il destinatario e, se chiesto, invia il PDF alla sua email.
 * In cassa il destinatario si scrive davanti al cliente; l'ordine di cassa non ha un cliente.
 */
export async function issueReceipt(ctx: Ctx, input: z.input<typeof IssueReceiptInput>): Promise<{ number: string; to: string | null }> {
  const data = IssueReceiptInput.parse(input);
  const before = await viewOrThrow(data.orderId);
  assertStaff(ctx, before, true);
  const view = await saveRecipient(ctx, before, data.recipient);
  if (data.send) await deliver(ctx, view);
  return { number: view.number, to: data.send ? view.recipient!.email : null };
}

/** Download dall'admin: `orders.read` sull'edizione, solo con il destinatario inserito. */
export async function receiptPdfForAdmin(ctx: Ctx, orderId: string): Promise<{ pdf: Buffer; fileName: string }> {
  const view = await viewOrThrow(orderId);
  assertStaff(ctx, view, false);
  return { pdf: await renderReceiptPdf(view), fileName: receiptFileName(view) };
}

/** Pagina "I miei biglietti": dati del modulo (chi ha il link è il cliente). */
export async function getReceiptForCustomer(orderId: string): Promise<ReceiptSummary | null> {
  const view = await getReceiptView(orderId);
  return view ? summary(view) : null;
}

/** Il cliente inserisce o corregge il destinatario e, se vuole, si fa mandare il PDF. */
export async function issueReceiptForCustomer(orderId: string, recipient: unknown, send: boolean): Promise<{ number: string }> {
  const view = await saveRecipient(null, await viewOrThrow(orderId), recipient);
  if (send) await deliver(null, view);
  return { number: view.number };
}
