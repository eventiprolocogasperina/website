import 'server-only';
// Merchandising dell'associazione: catalogo con varianti, magazzino unico, prenotazioni e vendite a mano,
// scheda cumulativa con le vendite degli eventi. Le vendite a mano sono ordini veri nell'edizione nascosta
// MERCH_EDITION_SLUG (stessi servizi dell'admin: bozza → conferma → pagamento), così hanno numero, ricevuta,
// rimborso, ricerca e Modello D senza casi speciali. Non tocca createOrder né la cassa: un prodotto di un
// evento collegato a una variante si vende come sempre e la scheda lo conta.
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { SETUP_SETTINGS_KEY } from '@/lib/edition-setup';
import { MERCH_EDITION_SLUG, MERCH_PAYMENTS, merchChannelOf, merchProductName, merchStock, type MerchChannel } from '@/lib/merch';
import type { Ctx } from '@/server/auth/context-shared';
import { can, canSomewhere } from '@/server/auth/permissions';
import { getDb, withTransaction, type Tx } from '@/server/db/client';
import { cashRegisters, editions, merchItems, merchMovements, merchOrders, merchVariants, orderLines, ordersV2, products, users } from '@/server/db/schema';
import { audit } from '@/server/domain/audit';
import { DomainError } from '@/server/domain/errors';
import { cancelOrder } from '@/server/domain/orders';
import { markOrderPaid } from '@/server/domain/orders/admin';
import { confirmDraftOrder, createDraftOrder } from '@/server/domain/orders/drafts';

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);
const uuid = z.string().uuid();

function assertRead(ctx: Ctx) {
  if (!canSomewhere(ctx, 'inventory.read')) throw new DomainError('FORBIDDEN');
}
function assertWrite(ctx: Ctx) {
  if (!can(ctx, 'inventory.write')) throw new DomainError('FORBIDDEN');
}
/** Le vendite a mano: chi può creare e modificare ordini nell'edizione del merchandising. */
export function canSellMerch(ctx: Ctx): boolean {
  return can(ctx, 'orders.edit', { edition: MERCH_EDITION_SLUG });
}

// ─── Edizione nascosta ────────────────────────────────────────────────────────

/**
 * L'edizione che contiene le vendite a mano: creata alla prima necessità, pubblicata (il canale admin
 * vende) e "Solo cassa" (il sito non la mostra né vende online). Mai conclusa né archiviata.
 */
export async function ensureMerchEdition(tx: Tx): Promise<{ id: string; slug: string }> {
  const [found] = await tx.select({ id: editions.id, slug: editions.slug }).from(editions).where(eq(editions.slug, MERCH_EDITION_SLUG));
  if (found) return found;
  const [row] = await tx
    .insert(editions)
    .values({
      slug: MERCH_EDITION_SLUG,
      title: 'Merchandising',
      subtitle: 'Prenotazioni e vendite fuori dagli eventi',
      status: 'published',
      moduleSettings: { [SETUP_SETTINGS_KEY]: { kind: 'pos', skipped: [] } },
    })
    .onConflictDoNothing({ target: editions.slug })
    .returning({ id: editions.id, slug: editions.slug });
  if (row) return row;
  const [again] = await tx.select({ id: editions.id, slug: editions.slug }).from(editions).where(eq(editions.slug, MERCH_EDITION_SLUG));
  return again;
}

/** Un prodotto dell'edizione nascosta per ogni variante, con nome e prezzo del listino. Nessun canale: lo vende solo l'admin. */
async function syncContainerProducts(tx: Tx, itemId: string) {
  const edition = await ensureMerchEdition(tx);
  const [item] = await tx.select().from(merchItems).where(eq(merchItems.id, itemId));
  const variants = await tx.select().from(merchVariants).where(eq(merchVariants.itemId, itemId)).orderBy(asc(merchVariants.sort));
  const existing = await tx
    .select()
    .from(products)
    .where(and(eq(products.editionId, edition.id), inArray(products.merchVariantId, variants.map((v) => v.id).concat(['00000000-0000-0000-0000-000000000000']))));
  for (const v of variants) {
    const values = {
      name: merchProductName(item.name, v.label),
      priceCents: item.priceCents,
      active: item.active && v.active,
      sort: item.sort * 100 + v.sort,
      updatedAt: new Date(),
    };
    const p = existing.find((x) => x.merchVariantId === v.id);
    if (p) await tx.update(products).set(values).where(eq(products.id, p.id));
    else
      await tx.insert(products).values({
        ...values,
        editionId: edition.id,
        kind: 'merch',
        channels: [],
        merchVariantId: v.id,
      });
  }
}

// ─── Catalogo ─────────────────────────────────────────────────────────────────

export const MerchItemInput = z.object({
  name: z.string().trim().min(2, 'Scrivi il nome dell’articolo.').max(120),
  description: optionalText(1000),
  priceCents: z.number({ error: 'Indica il prezzo.' }).int().min(0, 'Il prezzo non può essere negativo.').max(100_000),
  costCents: z
    .number()
    .int()
    .min(0)
    .max(100_000)
    .nullish()
    .transform((v) => v ?? null),
  active: z.boolean(),
  variants: z
    .array(
      z.object({
        id: uuid.nullish(),
        label: z.string().trim().max(60),
        active: z.boolean(),
      }),
    )
    .min(1, 'Serve almeno una variante (anche senza nome).')
    .max(40)
    .refine((vs) => new Set(vs.map((v) => v.label.toLowerCase())).size === vs.length, 'Due varianti hanno lo stesso nome.'),
});
export type MerchItemInput = z.input<typeof MerchItemInput>;

/** Crea o modifica un articolo e le sue varianti. Una variante non si cancella: si disattiva. */
export async function saveMerchItem(ctx: Ctx, id: string | null, input: MerchItemInput): Promise<{ id: string }> {
  assertWrite(ctx);
  const data = MerchItemInput.parse(input);
  return withTransaction(async (tx) => {
    let itemId = id;
    const fields = {
      name: data.name,
      description: data.description,
      priceCents: data.priceCents,
      costCents: data.costCents,
      active: data.active,
    };
    if (!itemId) {
      const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(merchItems);
      const [row] = await tx
        .insert(merchItems)
        .values({ ...fields, sort: n })
        .returning({ id: merchItems.id });
      itemId = row.id;
    } else {
      const [before] = await tx.select().from(merchItems).where(eq(merchItems.id, itemId)).for('update');
      if (!before) throw new DomainError('NOT_FOUND');
      await tx
        .update(merchItems)
        .set({ ...fields, updatedAt: new Date() })
        .where(eq(merchItems.id, itemId));
    }
    const current = await tx.select().from(merchVariants).where(eq(merchVariants.itemId, itemId));
    const kept = new Set<string>();
    for (const [i, v] of data.variants.entries()) {
      const own = v.id ? current.find((c) => c.id === v.id) : undefined;
      if (v.id && !own)
        throw new DomainError('NOT_FOUND', {
          message: 'Una variante non esiste più: ricarica la pagina.',
        });
      if (own) {
        kept.add(own.id);
        await tx
          .update(merchVariants)
          .set({
            label: v.label,
            active: v.active,
            sort: i,
            updatedAt: new Date(),
          })
          .where(eq(merchVariants.id, own.id));
      } else await tx.insert(merchVariants).values({ itemId, label: v.label, active: v.active, sort: i });
    }
    // Le varianti tolte dal modulo restano, spente: hanno movimenti e vendite.
    const removed = current.filter((c) => !kept.has(c.id) && c.active);
    if (removed.length)
      await tx
        .update(merchVariants)
        .set({ active: false, updatedAt: new Date() })
        .where(
          inArray(
            merchVariants.id,
            removed.map((r) => r.id),
          ),
        );
    await syncContainerProducts(tx, itemId);
    await audit(tx, ctx, id ? 'merch.item_updated' : 'merch.item_created', {
      entityType: 'merch_item',
      entityId: itemId,
      after: { ...fields, variants: data.variants.map((v) => v.label) },
    });
    return { id: itemId };
  });
}

// ─── Magazzino ────────────────────────────────────────────────────────────────

export const StockInput = z
  .object({
    /** load: pezzi arrivati; count: pezzi contati adesso (la rettifica è la differenza); correction: variazione con segno. */
    mode: z.enum(['load', 'count', 'correction']),
    quantity: z.number({ error: 'Scrivi quanti pezzi.' }).int('Solo numeri interi.').min(-10_000).max(10_000),
    reason: optionalText(300),
  })
  .refine((v) => v.mode !== 'load' || v.quantity > 0, {
    path: ['quantity'],
    message: 'Scrivi quanti pezzi sono arrivati.',
  })
  .refine((v) => v.mode !== 'count' || v.quantity >= 0, {
    path: ['quantity'],
    message: 'I pezzi contati non possono essere negativi.',
  })
  .refine((v) => v.mode !== 'correction' || v.quantity !== 0, {
    path: ['quantity'],
    message: 'La variazione non può essere zero.',
  })
  .refine((v) => v.mode === 'load' || (v.reason ?? '').length >= 3, {
    path: ['reason'],
    message: 'Scrivi il motivo della rettifica.',
  });

export async function adjustMerchStock(ctx: Ctx, variantId: string, input: z.input<typeof StockInput>): Promise<{ inStock: number }> {
  assertWrite(ctx);
  const data = StockInput.parse(input);
  return withTransaction(async (tx) => {
    const [v] = await tx.select().from(merchVariants).where(eq(merchVariants.id, variantId)).for('update');
    if (!v) throw new DomainError('NOT_FOUND');
    const before = (await variantCounts(tx, [variantId])).get(variantId) ?? EMPTY;
    const { inStock } = merchStock(before);
    const delta = data.mode === 'count' ? data.quantity - inStock : data.quantity;
    if (delta === 0) return { inStock };
    await tx.insert(merchMovements).values({
      variantId,
      kind: data.mode === 'load' ? 'load' : 'correction',
      quantity: delta,
      reason: data.reason,
      createdBy: ctx.user?.id ?? null,
    });
    await audit(tx, ctx, data.mode === 'load' ? 'merch.stock_loaded' : 'merch.stock_corrected', {
      entityType: 'merch_variant',
      entityId: variantId,
      before: { inStock },
      after: { inStock: inStock + delta },
      reason: data.reason,
    });
    return { inStock: inStock + delta };
  });
}

export async function variantMovements(ctx: Ctx, variantId: string) {
  assertRead(ctx);
  return getDb()
    .select({
      id: merchMovements.id,
      kind: merchMovements.kind,
      quantity: merchMovements.quantity,
      reason: merchMovements.reason,
      at: merchMovements.createdAt,
      by: users.name,
    })
    .from(merchMovements)
    .leftJoin(users, eq(users.id, merchMovements.createdBy))
    .where(eq(merchMovements.variantId, variantId))
    .orderBy(desc(merchMovements.createdAt))
    .limit(100);
}

// ─── Conteggi ─────────────────────────────────────────────────────────────────

type Counts = {
  movements: number;
  eventSold: number;
  delivered: number;
  reserved: number;
};
const EMPTY: Counts = { movements: 0, eventSold: 0, delivered: 0, reserved: 0 };
/** Stati in cui un ordine conta: in attesa (prenotato o da incassare) o pagato. Annullati, scaduti, rimborsati e bozze no. */
const LIVE = ['pending', 'paid', 'partially_refunded'] as const;
const PAID = ['paid', 'partially_refunded'];

/** Righe vendute di prodotti collegati al merch, raggruppate: base della scheda e del magazzino. */
async function soldRows(db: Tx | ReturnType<typeof getDb>, variantIds?: string[]) {
  return db
    .select({
      variantId: products.merchVariantId,
      editionId: editions.id,
      editionSlug: editions.slug,
      editionTitle: editions.title,
      channel: ordersV2.channel,
      status: ordersV2.status,
      delivered: sql<boolean>`${merchOrders.deliveredAt} is not null`,
      /** Prenotazione (a mano o in cassa): esce dal magazzino solo alla consegna. */
      reservation: sql<boolean>`${merchOrders.orderId} is not null`,
      quantity: sql<number>`sum(${orderLines.quantity})::int`,
      cents: sql<number>`sum(${orderLines.totalCents})::int`,
    })
    .from(orderLines)
    .innerJoin(products, eq(products.id, orderLines.productId))
    .innerJoin(ordersV2, eq(ordersV2.id, orderLines.orderId))
    .innerJoin(editions, eq(editions.id, ordersV2.editionId))
    .leftJoin(merchOrders, eq(merchOrders.orderId, ordersV2.id))
    .where(and(isNotNull(products.merchVariantId), isNull(ordersV2.deletedAt), inArray(ordersV2.status, [...LIVE]), variantIds ? inArray(products.merchVariantId, variantIds) : undefined))
    .groupBy(
      products.merchVariantId,
      editions.id,
      editions.slug,
      editions.title,
      ordersV2.channel,
      ordersV2.status,
      sql`${merchOrders.deliveredAt} is not null`,
      sql`${merchOrders.orderId} is not null`,
    );
}

async function variantCounts(db: Tx | ReturnType<typeof getDb>, variantIds?: string[]): Promise<Map<string, Counts>> {
  const [mov, sold] = await Promise.all([
    db
      .select({
        variantId: merchMovements.variantId,
        n: sql<number>`sum(${merchMovements.quantity})::int`,
      })
      .from(merchMovements)
      .where(variantIds ? inArray(merchMovements.variantId, variantIds) : undefined)
      .groupBy(merchMovements.variantId),
    soldRows(db, variantIds),
  ]);
  const out = new Map<string, Counts>();
  const get = (id: string) => out.get(id) ?? (out.set(id, { ...EMPTY }), out.get(id)!);
  for (const m of mov) get(m.variantId).movements += m.n;
  for (const r of sold) {
    const c = get(r.variantId!);
    if (r.reservation) {
      if (r.delivered) c.delivered += r.quantity;
      else c.reserved += r.quantity;
    } else if (PAID.includes(r.status)) c.eventSold += r.quantity;
  }
  return out;
}

/** Pezzi disponibili (in magazzino − prenotati) per variante: la cassa li mostra sui prodotti collegati. */
export async function merchAvailable(variantIds: string[]): Promise<Map<string, number>> {
  if (!variantIds.length) return new Map();
  const counts = await variantCounts(getDb(), variantIds);
  return new Map(variantIds.map((id) => [id, merchStock(counts.get(id) ?? EMPTY).available]));
}

export type MerchVariantRow = {
  id: string;
  label: string;
  active: boolean;
  inStock: number;
  reserved: number;
  available: number;
  sold: number;
  revenueCents: number;
};
export type MerchItemRow = {
  id: string;
  name: string;
  description: string | null;
  priceCents: number;
  costCents: number | null;
  active: boolean;
  variants: MerchVariantRow[];
  inStock: number;
  reserved: number;
  sold: number;
  revenueCents: number;
  /** Margine sulle vendite pagate: incasso − costo dei pezzi (solo se il costo è indicato). */
  marginCents: number | null;
};
export type MerchBreakdownRow = {
  editionSlug: string;
  editionTitle: string;
  channel: MerchChannel;
  itemId: string;
  variantId: string;
  quantity: number;
  cents: number;
};
export type MerchOverview = {
  items: MerchItemRow[];
  breakdown: MerchBreakdownRow[];
  totals: {
    inStock: number;
    reserved: number;
    sold: number;
    revenueCents: number;
    toCollectCents: number;
    toDeliver: number;
  };
};

/** La scheda cumulativa: articoli e varianti con magazzino, prenotati, venduti e incasso; vendite per evento e canale. */
export async function getMerchOverview(ctx: Ctx): Promise<MerchOverview> {
  assertRead(ctx);
  const db = getDb();
  const [items, variants, counts, sold, toCollect] = await Promise.all([
    db.select().from(merchItems).orderBy(asc(merchItems.sort), asc(merchItems.name)),
    db.select().from(merchVariants).orderBy(asc(merchVariants.sort)),
    variantCounts(db),
    soldRows(db),
    db
      .select({
        cents: sql<number>`coalesce(sum(${ordersV2.totalCents}), 0)::int`,
      })
      .from(ordersV2)
      .innerJoin(editions, eq(editions.id, ordersV2.editionId))
      .where(and(eq(editions.slug, MERCH_EDITION_SLUG), eq(ordersV2.status, 'pending'), isNull(ordersV2.deletedAt))),
  ]);
  const itemOf = new Map(variants.map((v) => [v.id, v.itemId]));
  const breakdown: MerchBreakdownRow[] = [];
  const soldBy = new Map<string, { sold: number; cents: number }>();
  for (const r of sold) {
    if (!PAID.includes(r.status) && r.editionSlug !== MERCH_EDITION_SLUG) continue;
    // A mano conta come venduto quando è pagato o consegnato; l'incasso solo quando è pagato.
    const isManual = r.editionSlug === MERCH_EDITION_SLUG;
    const counted = PAID.includes(r.status) || (r.reservation && r.delivered);
    if (!counted) continue;
    const cents = PAID.includes(r.status) ? r.cents : 0;
    const s = soldBy.get(r.variantId!) ?? { sold: 0, cents: 0 };
    s.sold += r.quantity;
    s.cents += cents;
    soldBy.set(r.variantId!, s);
    const channel = merchChannelOf(r.channel, isManual);
    const key = breakdown.find((b) => b.editionSlug === r.editionSlug && b.channel === channel && b.variantId === r.variantId);
    if (key) {
      key.quantity += r.quantity;
      key.cents += cents;
    } else
      breakdown.push({
        editionSlug: r.editionSlug,
        editionTitle: isManual ? 'Fuori dagli eventi' : r.editionTitle,
        channel,
        itemId: itemOf.get(r.variantId!) ?? '',
        variantId: r.variantId!,
        quantity: r.quantity,
        cents,
      });
  }
  const rows: MerchItemRow[] = items.map((it) => {
    const vs: MerchVariantRow[] = variants
      .filter((v) => v.itemId === it.id)
      .map((v) => {
        const c = counts.get(v.id) ?? EMPTY;
        const st = merchStock(c);
        const s = soldBy.get(v.id) ?? { sold: 0, cents: 0 };
        return {
          id: v.id,
          label: v.label,
          active: v.active,
          inStock: st.inStock,
          reserved: c.reserved,
          available: st.available,
          sold: s.sold,
          revenueCents: s.cents,
        };
      });
    const sum = (k: 'inStock' | 'reserved' | 'sold' | 'revenueCents') => vs.reduce((a, v) => a + v[k], 0);
    const revenueCents = sum('revenueCents');
    return {
      id: it.id,
      name: it.name,
      description: it.description,
      priceCents: it.priceCents,
      costCents: it.costCents,
      active: it.active,
      variants: vs,
      inStock: sum('inStock'),
      reserved: sum('reserved'),
      sold: sum('sold'),
      revenueCents,
      marginCents: it.costCents == null ? null : revenueCents - it.costCents * sum('sold'),
    };
  });
  return {
    items: rows,
    breakdown,
    totals: {
      inStock: rows.reduce((a, r) => a + r.inStock, 0),
      reserved: rows.reduce((a, r) => a + r.reserved, 0),
      sold: rows.reduce((a, r) => a + r.sold, 0),
      revenueCents: rows.reduce((a, r) => a + r.revenueCents, 0),
      toCollectCents: toCollect[0]?.cents ?? 0,
      toDeliver: rows.reduce((a, r) => a + r.reserved, 0),
    },
  };
}

// ─── Prenotazioni e vendite a mano ────────────────────────────────────────────

export const MerchOrderInput = z.object({
  contactName: z.string().trim().min(2, 'Scrivi nome e cognome.').max(120),
  contactPhone: z
    .string()
    .trim()
    .max(30)
    .regex(/^(\+?[\d\s.-]{6,})?$/, 'Telefono non valido.')
    .nullish()
    .transform((v) => v || null),
  lines: z
    .array(
      z.object({
        variantId: uuid,
        quantity: z.number().int().min(1, 'Almeno un pezzo.').max(500),
      }),
    )
    .min(1, 'Aggiungi almeno un articolo.')
    .max(30),
  payment: z.enum(MERCH_PAYMENTS),
  delivered: z.boolean(),
  note: optionalText(2000),
  idempotencyKey: z.string().trim().min(8).max(100),
});
export type MerchOrderInput = z.input<typeof MerchOrderInput>;

/**
 * Nuova prenotazione o vendita: bozza nell'edizione del merchandising, confermata subito
 * (contanti = pagata; altrimenti in attesa senza scadenza, poi "Segna come pagato" per POS o bonifico).
 * Il server prende i prezzi dal listino (§18.1). Riprovare con la stessa chiave non crea doppioni.
 */
export async function createMerchOrder(ctx: Ctx, input: MerchOrderInput): Promise<{ orderId: string; code: string }> {
  const data = MerchOrderInput.parse(input);
  if (!canSellMerch(ctx)) throw new DomainError('FORBIDDEN');
  const { edition, productIds } = await withTransaction(async (tx) => {
    const edition = await ensureMerchEdition(tx);
    const variantIds = [...new Set(data.lines.map((l) => l.variantId))];
    const vs = await tx
      .select({
        id: merchVariants.id,
        itemId: merchVariants.itemId,
        active: merchVariants.active,
        itemActive: merchItems.active,
      })
      .from(merchVariants)
      .innerJoin(merchItems, eq(merchItems.id, merchVariants.itemId))
      .where(inArray(merchVariants.id, variantIds));
    if (vs.length !== variantIds.length)
      throw new DomainError('NOT_FOUND', {
        message: 'Un articolo non esiste più: ricarica la pagina.',
      });
    if (vs.some((v) => !v.active || !v.itemActive))
      throw new DomainError('SALES_CLOSED', {
        message: 'Un articolo scelto non è più in vendita.',
      });
    let ps = await tx
      .select({ id: products.id, merchVariantId: products.merchVariantId })
      .from(products)
      .where(and(eq(products.editionId, edition.id), inArray(products.merchVariantId, variantIds)));
    if (ps.length !== variantIds.length) {
      for (const itemId of new Set(vs.map((v) => v.itemId))) await syncContainerProducts(tx, itemId);
      ps = await tx
        .select({ id: products.id, merchVariantId: products.merchVariantId })
        .from(products)
        .where(and(eq(products.editionId, edition.id), inArray(products.merchVariantId, variantIds)));
    }
    return {
      edition,
      productIds: new Map(ps.map((p) => [p.merchVariantId!, p.id])),
    };
  });

  const draft = await createDraftOrder(ctx, {
    editionId: edition.id,
    lines: data.lines.map((l) => ({
      productId: productIds.get(l.variantId)!,
      quantity: l.quantity,
    })),
    customer: null,
    note: data.note,
    idempotencyKey: data.idempotencyKey,
  });
  await getDb()
    .insert(merchOrders)
    .values({
      orderId: draft.id,
      contactName: data.contactName,
      contactPhone: data.contactPhone,
      deliveredAt: data.delivered ? new Date() : null,
      deliveredBy: data.delivered ? (ctx.user?.id ?? null) : null,
    })
    .onConflictDoNothing();
  if (draft.status === 'draft') {
    const confirmed = await confirmDraftOrder(ctx, {
      orderId: draft.id,
      mode: data.payment === 'cash' ? 'cash' : 'on_site',
    });
    if (confirmed.status === 'pending' && (data.payment === 'card_pos' || data.payment === 'bank_transfer')) await markOrderPaid(ctx, { orderId: draft.id, method: data.payment });
  }
  return { orderId: draft.id, code: draft.code };
}

async function merchOrderForWrite(tx: Tx, ctx: Ctx, orderId: string) {
  if (!canSellMerch(ctx)) throw new DomainError('FORBIDDEN');
  const [row] = await tx
    .select({ m: merchOrders, status: ordersV2.status, code: ordersV2.code })
    .from(merchOrders)
    .innerJoin(ordersV2, eq(ordersV2.id, merchOrders.orderId))
    .where(eq(merchOrders.orderId, orderId))
    .for('update', { of: merchOrders });
  if (!row) throw new DomainError('NOT_FOUND');
  return row;
}

/** Consegnato (o tolto per errore): i pezzi escono dal magazzino solo alla consegna. */
export async function setMerchDelivered(ctx: Ctx, orderId: string, delivered: boolean): Promise<void> {
  await withTransaction(async (tx) => {
    const row = await merchOrderForWrite(tx, ctx, orderId);
    if (!(LIVE as readonly string[]).includes(row.status))
      throw new DomainError('CONFLICT', {
        message: 'L’ordine è annullato o rimborsato.',
      });
    if (!!row.m.deliveredAt === delivered) return;
    await tx
      .update(merchOrders)
      .set({
        deliveredAt: delivered ? new Date() : null,
        deliveredBy: delivered ? (ctx.user?.id ?? null) : null,
        updatedAt: new Date(),
      })
      .where(eq(merchOrders.orderId, orderId));
    await audit(tx, ctx, delivered ? 'merch.delivered' : 'merch.undelivered', {
      entityType: 'order',
      entityId: orderId,
      edition: MERCH_EDITION_SLUG,
      after: { code: row.code },
    });
  });
}

export async function updateMerchContact(ctx: Ctx, orderId: string, input: { contactName: string; contactPhone?: string | null }): Promise<void> {
  const data = MerchOrderInput.pick({
    contactName: true,
    contactPhone: true,
  }).parse(input);
  await withTransaction(async (tx) => {
    await merchOrderForWrite(tx, ctx, orderId);
    await tx
      .update(merchOrders)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(merchOrders.orderId, orderId));
    await audit(tx, ctx, 'merch.contact_updated', {
      entityType: 'order',
      entityId: orderId,
      edition: MERCH_EDITION_SLUG,
    });
  });
}

/** Pagamento di una prenotazione, al ritiro o con bonifico: il server calcola quanto manca. */
export async function payMerchOrder(ctx: Ctx, orderId: string, method: 'cash' | 'card_pos' | 'bank_transfer'): Promise<void> {
  await withTransaction((tx) => merchOrderForWrite(tx, ctx, orderId));
  await markOrderPaid(ctx, { orderId, method });
}

/** Annulla una prenotazione non pagata (una pagata si rimborsa dalla scheda dell'ordine). */
export async function cancelMerchOrder(ctx: Ctx, orderId: string, reason: string): Promise<void> {
  await withTransaction((tx) => merchOrderForWrite(tx, ctx, orderId));
  await cancelOrder(ctx, { orderId, reason });
}

export type MerchOrderRow = {
  orderId: string;
  code: string;
  status: string;
  totalCents: number;
  contactName: string;
  contactPhone: string | null;
  deliveredAt: Date | null;
  createdAt: Date;
  lines: Array<{ name: string; quantity: number }>;
};

/** Prenotazioni e vendite a mano, dalla più recente. `open`: da consegnare o da incassare. */
export async function listMerchOrders(ctx: Ctx, opts: { open?: boolean; limit?: number } = {}): Promise<MerchOrderRow[]> {
  assertRead(ctx);
  const db = getDb();
  const rows = await db
    .select({
      m: merchOrders,
      code: ordersV2.code,
      status: ordersV2.status,
      totalCents: ordersV2.totalCents,
      createdAt: ordersV2.createdAt,
    })
    .from(merchOrders)
    .innerJoin(ordersV2, eq(ordersV2.id, merchOrders.orderId))
    .where(
      and(
        isNull(ordersV2.deletedAt),
        ne(ordersV2.status, 'draft'),
        opts.open ? sql`${ordersV2.status} in ('pending', 'paid', 'partially_refunded') and (${merchOrders.deliveredAt} is null or ${ordersV2.status} = 'pending')` : undefined,
      ),
    )
    .orderBy(desc(ordersV2.createdAt))
    .limit(opts.limit ?? 200);
  const lines = rows.length
    ? await db
        .select({
          orderId: orderLines.orderId,
          name: products.name,
          quantity: orderLines.quantity,
        })
        .from(orderLines)
        .innerJoin(products, eq(products.id, orderLines.productId))
        .where(
          inArray(
            orderLines.orderId,
            rows.map((r) => r.m.orderId),
          ),
        )
    : [];
  return rows.map((r) => ({
    orderId: r.m.orderId,
    code: r.code,
    status: r.status,
    totalCents: r.totalCents,
    contactName: r.m.contactName,
    contactPhone: r.m.contactPhone,
    deliveredAt: r.m.deliveredAt,
    createdAt: r.createdAt,
    lines: lines.filter((l) => l.orderId === r.m.orderId).map((l) => ({ name: l.name, quantity: l.quantity })),
  }));
}

// ─── Agli eventi ──────────────────────────────────────────────────────────────

/**
 * "Porta a un evento": un prodotto di cassa per ogni variante attiva, collegato al merch, nel catalogo
 * dell'edizione (prezzo del listino, modificabile poi nel catalogo). Le varianti già presenti si saltano.
 * `registerIds`: le casse con un elenco di prodotti limitato in cui farlo comparire (quelle senza limite
 * vendono già tutto il catalogo).
 */
export async function bringMerchToEdition(ctx: Ctx, itemId: string, editionSlug: string, registerIds: string[] = []): Promise<{ added: number; registers: number }> {
  if (editionSlug === MERCH_EDITION_SLUG) throw new DomainError('VALIDATION', { message: 'Scegli un evento.' });
  if (!can(ctx, 'catalog.edit', { edition: editionSlug })) throw new DomainError('FORBIDDEN');
  const regIds = z.array(uuid).max(50).parse(registerIds);
  return withTransaction(async (tx) => {
    const [edition] = await tx.select().from(editions).where(eq(editions.slug, editionSlug)).for('update');
    if (!edition) throw new DomainError('NOT_FOUND');
    if (edition.status === 'archived' || edition.status === 'concluded') throw new DomainError('EDITION_ARCHIVED');
    const [item] = await tx.select().from(merchItems).where(eq(merchItems.id, itemId));
    if (!item) throw new DomainError('NOT_FOUND');
    const vs = await tx
      .select()
      .from(merchVariants)
      .where(and(eq(merchVariants.itemId, itemId), eq(merchVariants.active, true)))
      .orderBy(asc(merchVariants.sort));
    const present = await tx
      .select({ id: products.id, v: products.merchVariantId })
      .from(products)
      .where(and(eq(products.editionId, edition.id), isNotNull(products.merchVariantId)));
    const [{ n }] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(products)
      .where(eq(products.editionId, edition.id));
    const toAdd = vs.filter((v) => !present.some((p) => p.v === v.id));
    const added = toAdd.length
      ? await tx
          .insert(products)
          .values(
            toAdd.map((v, i) => ({
              editionId: edition.id,
              kind: 'merch' as const,
              name: merchProductName(item.name, v.label),
              description: item.description,
              priceCents: item.priceCents,
              channels: ['pos'],
              merchVariantId: v.id,
              sort: n + i,
            })),
          )
          .returning({ id: products.id })
      : [];
    const itemProductIds = [...present.filter((p) => vs.some((v) => v.id === p.v)).map((p) => p.id), ...added.map((a) => a.id)];
    let registers = 0;
    if (regIds.length) {
      const regs = await tx
        .select()
        .from(cashRegisters)
        .where(and(eq(cashRegisters.editionId, edition.id), inArray(cashRegisters.id, regIds)));
      if (regs.length !== regIds.length) throw new DomainError('VALIDATION', { message: 'Una cassa scelta non è di questo evento.' });
      for (const r of regs) {
        if (!r.productIds) continue;
        const next = [...new Set([...r.productIds, ...itemProductIds])];
        if (next.length === r.productIds.length) continue;
        await tx.update(cashRegisters).set({ productIds: next, updatedAt: new Date() }).where(eq(cashRegisters.id, r.id));
        registers++;
      }
    }
    if (added.length || registers) await audit(tx, ctx, 'merch.brought_to_edition', { entityType: 'merch_item', entityId: itemId, edition: editionSlug, after: { products: added.length, registers } });
    return { added: added.length, registers };
  });
}

export type EditionRegisters = { slug: string; title: string; registers: Array<{ id: string; name: string; limited: boolean }> };

/** Casse attive delle edizioni, per "Porta a un evento": quelle limitate vanno scelte, le altre vendono già tutto. */
export async function registersByEdition(slugs: string[]): Promise<Map<string, Array<{ id: string; name: string; limited: boolean }>>> {
  const out = new Map<string, Array<{ id: string; name: string; limited: boolean }>>();
  if (!slugs.length) return out;
  const rows = await getDb()
    .select({ slug: editions.slug, id: cashRegisters.id, name: cashRegisters.name, productIds: cashRegisters.productIds })
    .from(cashRegisters)
    .innerJoin(editions, eq(editions.id, cashRegisters.editionId))
    .where(and(inArray(editions.slug, slugs), eq(cashRegisters.active, true)))
    .orderBy(asc(cashRegisters.sort), asc(cashRegisters.name));
  for (const r of rows) out.set(r.slug, [...(out.get(r.slug) ?? []), { id: r.id, name: r.name, limited: !!r.productIds }]);
  return out;
}

export type LinkableProduct = {
  id: string;
  name: string;
  editionSlug: string;
  editionTitle: string;
  merchVariantId: string | null;
  sold: number;
  priceCents: number;
  baseName: string;
  variantLabel: string;
};

const SIZE = /^(XXS|XS|S|M|L|XL|XXL|XXXL|2XL|3XL|4XL|\d{1,2}(?:-\d{1,2})?\s*(?:anni)?|taglia unica|unica|bambino|bambina|uomo|donna)$/i;

/**
 * Nome dell'articolo e variante da un nome di prodotto: "T-shirt Chi bellezza · XS" → "T-shirt Chi bellezza" + "XS".
 * Prova i separatori comuni (·, -, –, /, parentesi), poi l'ultima parola se è una taglia.
 */
export function splitProductName(name: string): { base: string; variant: string } {
  const n = name.trim();
  const paren = n.match(/^(.*\S)\s*\(([^)]+)\)$/);
  if (paren && SIZE.test(paren[2].trim())) return { base: paren[1].trim(), variant: paren[2].trim().toUpperCase() };
  for (const sep of [' · ', ' - ', ' – ', ' / ', ' | ', ', ']) {
    const i = n.lastIndexOf(sep);
    if (i > 0) return { base: n.slice(0, i).trim(), variant: n.slice(i + sep.length).trim() };
  }
  const words = n.split(/\s+/);
  const last = words.at(-1) ?? '';
  if (words.length > 1 && SIZE.test(last)) return { base: words.slice(0, -1).join(' '), variant: last.toUpperCase() };
  return { base: n, variant: '' };
}

/** Prodotti "Merchandising" degli eventi (anche già venduti), per collegarli a una variante e contarli nella scheda. */
export async function listLinkableProducts(ctx: Ctx): Promise<LinkableProduct[]> {
  assertWrite(ctx);
  const rows = await getDb()
    .select({
      id: products.id,
      name: products.name,
      priceCents: products.priceCents,
      editionSlug: editions.slug,
      editionTitle: editions.title,
      merchVariantId: products.merchVariantId,
      sold: sql<number>`coalesce((select sum(l.quantity) from order_lines l join orders_v2 o on o.id = l.order_id where l.product_id = ${products.id} and o.status in ('paid', 'partially_refunded') and o.deleted_at is null), 0)::int`,
    })
    .from(products)
    .innerJoin(editions, eq(editions.id, products.editionId))
    .where(and(eq(products.kind, 'merch'), ne(editions.slug, MERCH_EDITION_SLUG), ne(editions.status, 'archived')))
    .orderBy(desc(editions.startsAt), asc(products.sort));
  return rows.map((r) => {
    const { base, variant } = splitProductName(r.name);
    return { ...r, baseName: base, variantLabel: variant };
  });
}

export const ImportInput = z.object({
  productIds: z.array(uuid).min(1).max(40),
  name: z.string().trim().min(2, 'Scrivi il nome dell’articolo.').max(120),
});

/**
 * "Importa nel merch": dai prodotti merch di un evento nasce un articolo con una variante per prodotto
 * (taglia letta dal nome), e ogni prodotto resta collegato alla sua variante. Prezzo: quello del primo.
 * Le vendite già fatte di quei prodotti entrano nella scheda (come venduti agli eventi).
 */
export async function importMerchFromProducts(ctx: Ctx, input: z.input<typeof ImportInput>): Promise<{ itemId: string; linked: number }> {
  assertWrite(ctx);
  const data = ImportInput.parse(input);
  const ps = await getDb()
    .select({
      id: products.id,
      name: products.name,
      priceCents: products.priceCents,
      description: products.description,
      merchVariantId: products.merchVariantId,
      editionId: products.editionId,
      status: editions.status,
      slug: editions.slug,
    })
    .from(products)
    .innerJoin(editions, eq(editions.id, products.editionId))
    .where(inArray(products.id, data.productIds));
  if (ps.length !== new Set(data.productIds).size) throw new DomainError('NOT_FOUND', { message: 'Un prodotto non esiste più: ricarica la pagina.' });
  if (ps.some((p) => p.status === 'archived')) throw new DomainError('EDITION_ARCHIVED');
  if (ps.some((p) => p.merchVariantId)) throw new DomainError('CONFLICT', { message: 'Uno dei prodotti è già collegato a un articolo.' });
  if (ps.some((p) => p.slug === MERCH_EDITION_SLUG)) throw new DomainError('CONFLICT');
  const ordered = data.productIds.map((id) => ps.find((p) => p.id === id)!);
  const labels: string[] = [];
  for (const p of ordered) {
    const label = splitProductName(p.name).variant || (ordered.length === 1 ? '' : p.name);
    // Due prodotti con la stessa taglia (es. in due eventi diversi) vanno sulla stessa variante.
    if (!labels.some((l) => l.toLowerCase() === label.toLowerCase())) labels.push(label);
  }
  const { id: itemId } = await saveMerchItem(ctx, null, {
    name: data.name,
    description: ordered[0].description,
    priceCents: ordered[0].priceCents,
    active: true,
    variants: labels.map((label) => ({ label, active: true })),
  });
  const variants = await getDb().select().from(merchVariants).where(eq(merchVariants.itemId, itemId));
  for (const p of ordered) {
    const label = (splitProductName(p.name).variant || (ordered.length === 1 ? '' : p.name)).toLowerCase();
    const v = variants.find((x) => x.label.toLowerCase() === label)!;
    await linkProductToMerch(ctx, { productId: p.id, variantId: v.id });
  }
  return { itemId, linked: ordered.length };
}

export const LinkInput = z.object({ productId: uuid, variantId: uuid.nullable() });

/** Collega (o scollega) un prodotto di un evento a una variante. Non per le edizioni archiviate (§18.7). */
export async function linkProductToMerch(ctx: Ctx, input: z.input<typeof LinkInput>): Promise<void> {
  assertWrite(ctx);
  const data = LinkInput.parse(input);
  await withTransaction(async (tx) => {
    const [p] = await tx
      .select({ id: products.id, editionId: products.editionId, before: products.merchVariantId, slug: editions.slug, status: editions.status })
      .from(products)
      .innerJoin(editions, eq(editions.id, products.editionId))
      .where(eq(products.id, data.productId))
      .for('update', { of: products });
    if (!p) throw new DomainError('NOT_FOUND');
    if (p.status === 'archived') throw new DomainError('EDITION_ARCHIVED');
    if (p.slug === MERCH_EDITION_SLUG) throw new DomainError('CONFLICT');
    if (data.variantId) {
      const [v] = await tx.select({ id: merchVariants.id }).from(merchVariants).where(eq(merchVariants.id, data.variantId));
      if (!v) throw new DomainError('NOT_FOUND');
      const [dup] = await tx
        .select({ id: products.id })
        .from(products)
        .where(and(eq(products.editionId, p.editionId), eq(products.merchVariantId, data.variantId), ne(products.id, p.id)));
      if (dup) throw new DomainError('CONFLICT', { message: 'In questo evento c’è già un prodotto collegato a quella variante.' });
    }
    await tx.update(products).set({ merchVariantId: data.variantId, updatedAt: new Date() }).where(eq(products.id, p.id));
    await audit(tx, ctx, 'merch.product_linked', { entityType: 'product', entityId: p.id, edition: p.slug, before: { merchVariantId: p.before }, after: { merchVariantId: data.variantId } });
  });
}
