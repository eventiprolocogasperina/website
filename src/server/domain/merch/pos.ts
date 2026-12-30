import 'server-only';
// Merchandising dalla cassa (§12.1): prenotare (pagato subito o al ritiro), vedere le prenotazioni da
// ritirare (anche quelle fatte fuori dagli eventi), consegnare e incassare sul turno in corso.
// - Pagata subito: è una vendita di cassa normale dell'evento (Z, numero, scontrino) con la riga in
//   merch_orders, così i pezzi escono dal magazzino solo alla consegna.
// - Non pagata: ordine nell'edizione nascosta del merchandising (come le prenotazioni a mano); chi vende in
//   cassa può crearlo anche senza orders.edit su quell'edizione, solo per questo.
// - Incasso di una prenotazione al ritiro: pagamento sul turno di cassa (entra nella Z della cassa), l'ordine
//   resta nella sua edizione (nel Modello D conta dove è stato prenotato).
// Al cassiere non si mostra il telefono: solo nome, articoli e importi.
import { and, desc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { MERCH_EDITION_SLUG } from '@/lib/merch';
import { formatMoney } from '@/lib/money';
import type { Ctx } from '@/server/auth/context-shared';
import { can } from '@/server/auth/permissions';
import { getDb, withTransaction } from '@/server/db/client';
import { cashRegisters, cashSales, cashSessions, editions, merchOrders, orderLines, ordersV2, payments, products, refundsV2 } from '@/server/db/schema';
import { audit } from '@/server/domain/audit';
import { collectPayOnSite, type CollectResult } from '@/server/domain/cash/collect';
import { sell, type SaleResult } from '@/server/domain/cash/sales';
import { assertDeviceRegister } from '@/server/domain/cash/shared';
import { DomainError } from '@/server/domain/errors';
import { publish, type DomainEvent } from '@/server/domain/events';
import { lockOrder } from '@/server/domain/orders/shared';
import { applyPayment, summarizePayments } from '@/server/domain/payments';
import { createMerchOrder } from './index';

const uuid = z.string().uuid();

function assertPos(ctx: Ctx, edition: string) {
  if (!can(ctx, 'pos.sell', { edition })) throw new DomainError('FORBIDDEN');
  if (ctx.device && ctx.device.edition !== edition) throw new DomainError('FORBIDDEN');
}

/** Chi vende in cassa registra la prenotazione nell'edizione del merchandising, e nient'altro lì. */
function withMerchOrders(ctx: Ctx): Ctx {
  return { ...ctx, permissions: [...(ctx.permissions ?? []), { permission: 'orders.edit', edition: MERCH_EDITION_SLUG }] };
}

export const PosReserveInput = z.object({
  cashSessionId: uuid,
  contactName: z.string().trim().min(2, 'Scrivi nome e cognome.').max(120),
  contactPhone: z
    .string()
    .trim()
    .max(30)
    .regex(/^(\+?[\d\s.-]{6,})?$/, 'Telefono non valido.')
    .nullish()
    .transform((v) => v || null),
  lines: z
    .array(z.object({ productId: uuid, quantity: z.number().int().min(1).max(50) }))
    .min(1, 'Scegli almeno un articolo.')
    .max(30),
  /** null: paga al ritiro. */
  pay: z.object({ method: z.enum(['cash', 'card_pos']), cashReceivedCents: z.number().int().min(0).max(1_000_000).nullish() }).nullable(),
  idempotencyKey: z.string().trim().min(8).max(100),
  expectedTotalCents: z.number().int().min(0).nullish(),
});
export type PosReserveInput = z.input<typeof PosReserveInput>;

export type PosReserveResult = { orderId: string; code: string; totalCents: number; paid: boolean; sale: SaleResult | null };

/** Prenotazione dalla cassa: pagata subito (vendita dell'evento) o al ritiro (ordine del merchandising). */
export async function reserveMerchAtPos(ctx: Ctx, input: PosReserveInput): Promise<PosReserveResult> {
  const data = PosReserveInput.parse(input);
  const db = getDb();
  const [session] = await db
    .select({ editionId: cashSessions.editionId, edition: editions.slug, title: editions.title, registerId: cashSessions.registerId, closedAt: cashSessions.closedAt })
    .from(cashSessions)
    .innerJoin(editions, eq(editions.id, cashSessions.editionId))
    .where(eq(cashSessions.id, data.cashSessionId));
  if (!session) throw new DomainError('NOT_FOUND', { message: 'Turno di cassa non trovato. Riapri il turno.' });
  assertPos(ctx, session.edition);
  assertDeviceRegister(ctx, session.registerId);
  if (session.closedAt) throw new DomainError('CONFLICT', { message: 'Il turno è stato chiuso. Apri un nuovo turno per continuare.' });
  const ids = [...new Set(data.lines.map((l) => l.productId))];
  const ps = await db
    .select({ id: products.id, merchVariantId: products.merchVariantId })
    .from(products)
    .where(and(eq(products.editionId, session.editionId), inArray(products.id, ids)));
  if (ps.length !== ids.length || ps.some((p) => !p.merchVariantId)) throw new DomainError('VALIDATION', { message: 'Si prenotano solo gli articoli del merchandising di questo evento.' });

  if (data.pay) {
    const contact = { contactName: data.contactName, contactPhone: data.contactPhone };
    const sale = await sell(
      ctx,
      {
        cashSessionId: data.cashSessionId,
        lines: data.lines,
        method: data.pay.method,
        cashReceivedCents: data.pay.cashReceivedCents,
        idempotencyKey: data.idempotencyKey,
        expectedTotalCents: data.expectedTotalCents,
      },
      {
        afterSale: async (tx, { order }) => {
          await tx
            .insert(merchOrders)
            .values({ orderId: order.id, ...contact })
            .onConflictDoNothing();
          await audit(tx, ctx, 'merch.reserved_at_pos', { entityType: 'order', entityId: order.id, edition: session.edition, after: { code: order.code, paid: true } });
        },
      },
    );
    return { orderId: sale.orderId, code: sale.code, totalCents: sale.totalCents, paid: true, sale };
  }

  const variantOf = new Map(ps.map((p) => [p.id, p.merchVariantId!]));
  const r = await createMerchOrder(withMerchOrders(ctx), {
    contactName: data.contactName,
    contactPhone: data.contactPhone,
    lines: data.lines.map((l) => ({ variantId: variantOf.get(l.productId)!, quantity: l.quantity })),
    payment: 'none',
    delivered: false,
    note: `Prenotata in cassa a ${session.title}`,
    idempotencyKey: data.idempotencyKey,
  });
  const [o] = await db.select({ totalCents: ordersV2.totalCents }).from(ordersV2).where(eq(ordersV2.id, r.orderId));
  return { orderId: r.orderId, code: r.code, totalCents: o?.totalCents ?? 0, paid: false, sale: null };
}

export type PosPickup = { orderId: string; code: string; name: string; summary: string; totalCents: number; dueCents: number; delivered: boolean; where: string; at: string };

/** Prenotazioni da ritirare o da incassare, di ogni evento e fuori dagli eventi, per nome o codice. */
export async function listPosPickups(ctx: Ctx, editionSlug: string, query: string): Promise<PosPickup[]> {
  assertPos(ctx, editionSlug);
  const q = z
    .string()
    .trim()
    .max(80)
    .parse(query)
    .replace(/[%_\\]/g, '');
  const db = getDb();
  const rows = await db
    .select({ m: merchOrders, o: ordersV2, where: editions.title, slug: editions.slug })
    .from(merchOrders)
    .innerJoin(ordersV2, eq(ordersV2.id, merchOrders.orderId))
    .innerJoin(editions, eq(editions.id, ordersV2.editionId))
    .where(
      and(
        isNull(ordersV2.deletedAt),
        sql`${ordersV2.status} in ('pending', 'paid', 'partially_refunded') and (${merchOrders.deliveredAt} is null or ${ordersV2.status} = 'pending')`,
        q ? or(ilike(ordersV2.code, `%${q}%`), ilike(merchOrders.contactName, `%${q}%`)) : undefined,
      ),
    )
    .orderBy(desc(ordersV2.createdAt))
    .limit(40);
  if (!rows.length) return [];
  const ids = rows.map((r) => r.o.id);
  const [lines, pay, ref] = await Promise.all([
    db
      .select({ orderId: orderLines.orderId, name: products.name, quantity: orderLines.quantity })
      .from(orderLines)
      .innerJoin(products, eq(products.id, orderLines.productId))
      .where(inArray(orderLines.orderId, ids)),
    db.select().from(payments).where(inArray(payments.orderId, ids)),
    db.select().from(refundsV2).where(inArray(refundsV2.orderId, ids)),
  ]);
  return rows.map(({ m, o, where, slug }) => ({
    orderId: o.id,
    code: o.code,
    name: m.contactName,
    summary: lines
      .filter((l) => l.orderId === o.id)
      .map((l) => `${l.quantity} × ${l.name}`)
      .join(', '),
    totalCents: o.totalCents,
    dueCents: summarizePayments(
      o.totalCents,
      pay.filter((p) => p.orderId === o.id),
      ref.filter((r) => r.orderId === o.id),
    ).dueCents,
    delivered: !!m.deliveredAt,
    where: slug === MERCH_EDITION_SLUG ? 'Prenotazione merch' : where,
    at: o.createdAt.toISOString(),
  }));
}

/** "Consegnato" dalla cassa: i pezzi escono dal magazzino. */
export async function deliverMerchAtPos(ctx: Ctx, editionSlug: string, orderId: string): Promise<void> {
  assertPos(ctx, editionSlug);
  const id = uuid.parse(orderId);
  await withTransaction(async (tx) => {
    const [row] = await tx
      .select({ m: merchOrders, status: ordersV2.status, code: ordersV2.code })
      .from(merchOrders)
      .innerJoin(ordersV2, eq(ordersV2.id, merchOrders.orderId))
      .where(eq(merchOrders.orderId, id))
      .for('update', { of: merchOrders });
    if (!row) throw new DomainError('NOT_FOUND');
    if (!['pending', 'paid', 'partially_refunded'].includes(row.status)) throw new DomainError('CONFLICT', { message: 'La prenotazione è annullata o rimborsata.' });
    if (row.m.deliveredAt) return;
    await tx
      .update(merchOrders)
      .set({ deliveredAt: new Date(), deliveredBy: ctx.user?.id ?? null, updatedAt: new Date() })
      .where(eq(merchOrders.orderId, id));
    await audit(tx, ctx, 'merch.delivered', { entityType: 'order', entityId: id, edition: editionSlug, after: { code: row.code, via: 'cassa' } });
  });
}

export const PosCollectInput = z.object({
  orderId: uuid,
  cashSessionId: uuid,
  method: z.enum(['cash', 'card_pos']),
  cashReceivedCents: z.number().int().min(0).max(1_000_000).nullish(),
  idempotencyKey: z.string().trim().min(8).max(100),
  expectedDueCents: z.number().int().min(0),
});

/**
 * Incasso di una prenotazione al ritiro, sul turno di cassa in corso. Se la prenotazione è dello stesso
 * evento passa dall'incasso "Paga in loco"; se è del merchandising il pagamento va sul turno di questo
 * evento (Z della cassa) e l'ordine resta nel merchandising. Idempotente sulla chiave del telefono.
 */
export async function collectMerchAtPos(ctx: Ctx, editionSlug: string, input: z.input<typeof PosCollectInput>, opts: { now?: Date } = {}): Promise<CollectResult> {
  const data = PosCollectInput.parse(input);
  assertPos(ctx, editionSlug);
  const [own] = await getDb()
    .select({ slug: editions.slug })
    .from(merchOrders)
    .innerJoin(ordersV2, eq(ordersV2.id, merchOrders.orderId))
    .innerJoin(editions, eq(editions.id, ordersV2.editionId))
    .where(eq(merchOrders.orderId, data.orderId));
  if (!own) throw new DomainError('NOT_FOUND');
  if (own.slug === editionSlug) return collectPayOnSite(ctx, data, { via: 'cassa', now: opts.now });
  if (own.slug !== MERCH_EDITION_SLUG) throw new DomainError('CONFLICT', { message: 'Questa prenotazione è di un altro evento: si incassa nella sua cassa.' });

  const now = opts.now ?? new Date();
  const providerRef = `onsite:${data.idempotencyKey}`;
  const events: DomainEvent[] = [];
  const result = await withTransaction(async (tx): Promise<CollectResult> => {
    const locked = await lockOrder(tx, data.orderId);
    const { order } = locked;
    const [again] = await tx.select().from(payments).where(eq(payments.providerRef, providerRef));
    if (again) {
      if (again.orderId !== order.id) throw new DomainError('CONFLICT', { message: 'Questa chiave è già stata usata per un altro ordine.' });
      const [sale] = await tx
        .select({ s: cashSales, register: cashRegisters.name })
        .from(cashSales)
        .innerJoin(cashRegisters, eq(cashRegisters.id, cashSales.registerId))
        .where(eq(cashSales.orderId, order.id));
      return {
        orderId: order.id,
        code: order.code,
        amountCents: again.amountCents,
        method: again.method as 'cash' | 'card_pos',
        changeCents: sale?.s.changeCents ?? null,
        register: sale?.register ?? '',
        duplicate: true,
      };
    }
    if (order.status !== 'pending') throw new DomainError('CONFLICT', { message: 'La prenotazione è già pagata o annullata.' });
    const [shift] = await tx
      .select({ id: cashSessions.id, registerId: cashSessions.registerId, closedAt: cashSessions.closedAt, editionId: cashSessions.editionId, slug: editions.slug, register: cashRegisters.name })
      .from(cashSessions)
      .innerJoin(cashRegisters, eq(cashRegisters.id, cashSessions.registerId))
      .innerJoin(editions, eq(editions.id, cashSessions.editionId))
      .where(eq(cashSessions.id, data.cashSessionId))
      .for('share', { of: cashSessions });
    if (!shift || shift.slug !== editionSlug) throw new DomainError('VALIDATION', { message: 'Il turno non è di questa edizione.' });
    if (shift.closedAt) throw new DomainError('CONFLICT', { message: 'Il turno è stato chiuso. Apri un nuovo turno per incassare.' });
    assertDeviceRegister(ctx, shift.registerId);
    const [pay, ref] = await Promise.all([tx.select().from(payments).where(eq(payments.orderId, order.id)), tx.select().from(refundsV2).where(eq(refundsV2.orderId, order.id))]);
    const due = summarizePayments(order.totalCents, pay, ref).dueCents;
    if (due <= 0) throw new DomainError('CONFLICT', { message: 'Non c’è niente da incassare su questa prenotazione.' });
    if (data.expectedDueCents !== due) throw new DomainError('PRICE_CHANGED', { message: `L’importo da pagare è cambiato: ora è ${formatMoney(due)}.` });
    let received: number | null = null;
    let change: number | null = null;
    if (data.method === 'cash') {
      received = data.cashReceivedCents ?? due;
      if (received < due) throw new DomainError('VALIDATION', { message: 'Il contante ricevuto è meno del dovuto.' });
      change = received - due;
    }
    const [already] = await tx.select({ orderId: cashSales.orderId }).from(cashSales).where(eq(cashSales.orderId, order.id));
    if (already) throw new DomainError('CONFLICT', { message: 'La prenotazione risulta già incassata in cassa.' });
    // La riga di cassa sta nell'edizione del turno: entra nella Z di questa cassa.
    await tx
      .insert(cashSales)
      .values({ orderId: order.id, editionId: shift.editionId, cashSessionId: shift.id, registerId: shift.registerId, number: null, cashReceivedCents: received, changeCents: change });
    const paid = await applyPayment(tx, ctx, locked, { orderId: order.id, method: data.method, amountCents: due, status: 'succeeded', providerRef, raw: null, cashSessionId: shift.id }, now, events);
    if (paid.orderStatus !== 'paid') throw new DomainError('CONFLICT', { message: 'La prenotazione non risulta pagata dopo l’incasso. Chiama un responsabile.' });
    await audit(tx, ctx, 'order.collected_on_site', {
      entityType: 'order',
      entityId: order.id,
      edition: MERCH_EDITION_SLUG,
      before: { status: order.status },
      after: { status: 'paid', via: 'cassa', register: shift.register, shiftEdition: editionSlug, method: data.method, amountCents: due, paymentId: paid.paymentId },
    });
    return { orderId: order.id, code: order.code, amountCents: due, method: data.method, changeCents: change, register: shift.register, duplicate: false };
  });
  await publish(events);
  return result;
}
