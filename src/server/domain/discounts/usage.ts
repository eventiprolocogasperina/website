import 'server-only';
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, ne, or, sql, type SQL } from 'drizzle-orm';
import type { Ctx } from '@/server/auth/context-shared';
import { can } from '@/server/auth/permissions';
import { getDb } from '@/server/db/client';
import { associationMembers, customers, discountsV2, editions, ordersV2, sessions, users } from '@/server/db/schema';
import { DomainError } from '@/server/domain/errors';

/**
 * Utilizzi dei codici sconto (Vendite › Sconti). Ogni ordine del nucleo nuovo ricorda il codice usato
 * (`orders_v2.discount_id`), quindi gli utilizzi si leggono dagli ordini e non serve una tabella nuova.
 *
 * Un utilizzo "conta" quando l'ordine è pagato (anche se rimborsato in parte). Gli ordini in attesa,
 * scaduti, annullati o rimborsati del tutto si mostrano a parte e non entrano nei totali. Le bozze non
 * hanno ancora usato il codice e non compaiono.
 */
export const COUNTED_STATUSES = ['paid', 'partially_refunded'] as const;

export type UsageFilters = { edition: string | null; from: string | null; to: string | null };

const SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Filtri dall'URL: `edizione`, `dal`, `al` (AAAA-MM-GG, ora di Roma). I valori non validi si ignorano. */
export function parseUsageFilters(sp: URLSearchParams | Record<string, string | string[] | undefined>): UsageFilters {
  const get = (k: string) => {
    const v = sp instanceof URLSearchParams ? sp.get(k) : sp[k];
    return (Array.isArray(v) ? v[0] : v) ?? null;
  };
  const edition = get('edizione');
  const from = get('dal');
  const to = get('al');
  return {
    edition: edition && SLUG.test(edition) ? edition : null,
    from: from && DAY.test(from) ? from : null,
    to: to && DAY.test(to) ? to : null,
  };
}

export const hasFilters = (f: UsageFilters) => !!(f.edition || f.from || f.to);

/** Vede gli utilizzi chi gestisce il catalogo o legge gli ordini a livello di associazione. */
function assertCanView(ctx: Ctx) {
  if (!can(ctx, 'catalog.edit') && !can(ctx, 'orders.read')) throw new DomainError('FORBIDDEN');
}

const counted = sql`${ordersV2.status} in ('paid', 'partially_refunded')`;

function orderConditions(f: UsageFilters): SQL | undefined {
  return and(
    isNotNull(ordersV2.discountId),
    isNull(ordersV2.deletedAt),
    ne(ordersV2.status, 'draft'),
    f.edition ? eq(editions.slug, f.edition) : undefined,
    f.from ? gte(ordersV2.createdAt, sql`(${f.from}::date)::timestamp AT TIME ZONE 'Europe/Rome'`) : undefined,
    f.to ? lt(ordersV2.createdAt, sql`((${f.to}::date + 1))::timestamp AT TIME ZONE 'Europe/Rome'`) : undefined,
  );
}

export type DiscountSummary = {
  id: string;
  code: string;
  kind: 'percent' | 'fixed';
  value: number;
  active: boolean;
  maxUses: number | null;
  validFrom: string | null;
  validUntil: string | null;
  editionSlug: string | null;
  editionTitle: string | null;
  /** Codice personale di un socio. */
  member: { id: string; name: string; number: number | null } | null;
  /** Ordini pagati con il codice (nel periodo/edizione dei filtri). */
  uses: number;
  discountCents: number;
  /** Incasso degli ordini pagati con il codice, dopo lo sconto. */
  revenueCents: number;
  lastUsedAt: string | null;
  /** Ordini con il codice che non contano: in attesa, scaduti, annullati, rimborsati. */
  notCounted: number;
  /**
   * Utilizzi registrati dal sistema di prima, senza ordine collegato (contatore copiato dalla vecchia
   * tabella `discounts`). Solo senza filtri: non hanno data né edizione.
   */
  legacyUses: number;
  /** Mai usato e non in un'edizione archiviata: si può eliminare (altrimenti solo disattivare). */
  deletable: boolean;
};

const memberOf = (r: { memberId: string | null; first: string | null; last: string | null; number: number | null }) =>
  r.memberId ? { id: r.memberId, name: `${r.last ?? ''} ${r.first ?? ''}`.trim(), number: r.number } : null;

const discountColumns = {
  id: discountsV2.id,
  code: discountsV2.code,
  kind: discountsV2.kind,
  value: discountsV2.value,
  active: discountsV2.active,
  maxUses: discountsV2.maxUses,
  usedCount: discountsV2.usedCount,
  validFrom: discountsV2.validFrom,
  validUntil: discountsV2.validUntil,
  createdAt: discountsV2.createdAt,
  editionSlug: editions.slug,
  editionTitle: editions.title,
  editionStatus: editions.status,
  memberId: discountsV2.memberId,
  first: associationMembers.firstName,
  last: associationMembers.lastName,
  number: associationMembers.number,
};

type OrderStats = { uses: number; discountCents: number; revenueCents: number; lastUsedAt: Date | null; notCounted: number; all: number };

/** Statistiche per codice, in una sola query raggruppata. */
async function statsByDiscount(f: UsageFilters, discountIds?: string[]): Promise<Map<string, OrderStats>> {
  const rows = await getDb()
    .select({
      discountId: ordersV2.discountId,
      uses: sql<number>`count(*) filter (where ${counted})`.mapWith(Number),
      discountCents: sql<number>`coalesce(sum(${ordersV2.discountCents}) filter (where ${counted}), 0)`.mapWith(Number),
      revenueCents: sql<number>`coalesce(sum(${ordersV2.totalCents}) filter (where ${counted}), 0)`.mapWith(Number),
      lastUsedAt: sql<Date | null>`max(${ordersV2.createdAt}) filter (where ${counted})`.mapWith((v) => (v ? new Date(v) : null)),
      notCounted: sql<number>`count(*) filter (where not (${counted}))`.mapWith(Number),
      all: sql<number>`count(*)`.mapWith(Number),
    })
    .from(ordersV2)
    .innerJoin(editions, eq(editions.id, ordersV2.editionId))
    .where(and(orderConditions(f), discountIds ? inArray(ordersV2.discountId, discountIds.length ? discountIds : ['00000000-0000-0000-0000-000000000000']) : undefined))
    .groupBy(ordersV2.discountId);
  return new Map(rows.map((r) => [r.discountId!, r]));
}

/**
 * Ogni ordine creato con un codice ha fatto salire `used_count` di 1; quello che avanza sono utilizzi
 * del sistema di prima, copiati con il contatore ma senza ordine. (Un ordine scaduto e poi pagato in
 * ritardo fa salire il contatore due volte: è raro e al più aggiunge 1 a questo numero.)
 */
const legacyUsesOf = (usedCount: number, allOrders: number) => Math.max(usedCount - allOrders, 0);

/** Le edizioni per il filtro, dalla più recente. */
export async function editionOptions(): Promise<{ slug: string; title: string }[]> {
  return getDb().select({ slug: editions.slug, title: editions.title }).from(editions).orderBy(desc(editions.createdAt));
}

export type DiscountsOverview = {
  discounts: DiscountSummary[];
  totals: { uses: number; discountCents: number; revenueCents: number; usedCodes: number; legacyUses: number };
  editions: { slug: string; title: string }[];
};

/** Tutti i codici (di ogni edizione e per tutte le edizioni) con i loro utilizzi. */
export async function listDiscountsWithUsage(ctx: Ctx, f: UsageFilters): Promise<DiscountsOverview> {
  assertCanView(ctx);
  const db = getDb();
  const [codes, editionList, stats] = await Promise.all([
    db
      .select(discountColumns)
      .from(discountsV2)
      .leftJoin(editions, eq(editions.id, discountsV2.editionId))
      .leftJoin(associationMembers, eq(associationMembers.id, discountsV2.memberId))
      .where(f.edition ? or(isNull(discountsV2.editionId), eq(editions.slug, f.edition)) : undefined)
      .orderBy(asc(discountsV2.code)),
    editionOptions(),
    statsByDiscount(f),
  ]);
  // Il confronto con il contatore vale solo su tutti gli ordini, senza filtri.
  const filtered = hasFilters(f);

  const discounts: DiscountSummary[] = codes.map((d) => {
    const s = stats.get(d.id);
    return {
      id: d.id,
      code: d.code,
      kind: d.kind,
      value: d.value,
      active: d.active,
      maxUses: d.maxUses,
      validFrom: d.validFrom?.toISOString() ?? null,
      validUntil: d.validUntil?.toISOString() ?? null,
      editionSlug: d.editionSlug,
      editionTitle: d.editionTitle,
      member: memberOf(d),
      uses: s?.uses ?? 0,
      discountCents: s?.discountCents ?? 0,
      revenueCents: s?.revenueCents ?? 0,
      lastUsedAt: s?.lastUsedAt?.toISOString() ?? null,
      notCounted: s?.notCounted ?? 0,
      legacyUses: filtered ? 0 : legacyUsesOf(d.usedCount, s?.all ?? 0),
      deletable: d.usedCount === 0 && d.editionStatus !== 'archived',
    };
  });

  // Prima i codici usati di recente, poi quelli mai usati in ordine alfabetico.
  discounts.sort((a, b) => (b.lastUsedAt ?? '').localeCompare(a.lastUsedAt ?? '') || b.legacyUses - a.legacyUses || a.code.localeCompare(b.code));

  return {
    discounts,
    totals: {
      uses: discounts.reduce((n, d) => n + d.uses, 0),
      discountCents: discounts.reduce((n, d) => n + d.discountCents, 0),
      revenueCents: discounts.reduce((n, d) => n + d.revenueCents, 0),
      usedCodes: discounts.filter((d) => d.uses > 0).length,
      legacyUses: discounts.reduce((n, d) => n + d.legacyUses, 0),
    },
    editions: editionList,
  };
}

export type UsageRow = {
  orderId: string;
  orderCode: string;
  discountCode: string;
  createdAt: string;
  paidAt: string | null;
  status: string;
  counted: boolean;
  channel: string;
  editionSlug: string;
  editionTitle: string;
  sessionLabel: string | null;
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  /** null se chi guarda non può leggere gli ordini di quell'edizione. */
  customer: { name: string | null; email: string; phone: string | null } | null;
  /** Chi ha battuto l'ordine in cassa o in admin. */
  operator: string | null;
  /** true se chi guarda può aprire l'ordine. */
  canOpen: boolean;
};

export const USAGE_LIMIT = 1000;

/** Utilizzi uno per uno, dal più recente. `discountId` null = tutti i codici (per l'esportazione). */
export async function listUsages(ctx: Ctx, discountId: string | null, f: UsageFilters, limit = USAGE_LIMIT): Promise<UsageRow[]> {
  assertCanView(ctx);
  const rows = await getDb()
    .select({
      orderId: ordersV2.id,
      orderCode: ordersV2.code,
      discountCode: discountsV2.code,
      createdAt: ordersV2.createdAt,
      paidAt: ordersV2.paidAt,
      status: ordersV2.status,
      channel: ordersV2.channel,
      editionSlug: editions.slug,
      editionTitle: editions.title,
      sessionLabel: sessions.label,
      subtotalCents: ordersV2.subtotalCents,
      discountCents: ordersV2.discountCents,
      totalCents: ordersV2.totalCents,
      name: customers.name,
      email: customers.email,
      phone: customers.phone,
      operator: users.name,
    })
    .from(ordersV2)
    .innerJoin(editions, eq(editions.id, ordersV2.editionId))
    .innerJoin(discountsV2, eq(discountsV2.id, ordersV2.discountId))
    .leftJoin(sessions, eq(sessions.id, ordersV2.sessionId))
    .leftJoin(customers, eq(customers.id, ordersV2.customerId))
    .leftJoin(users, eq(users.id, ordersV2.operatorId))
    .where(and(orderConditions(f), discountId ? eq(ordersV2.discountId, discountId) : undefined))
    .orderBy(desc(ordersV2.createdAt), desc(ordersV2.id))
    .limit(limit);

  const readable = new Map<string, boolean>();
  const canRead = (slug: string) => {
    if (!readable.has(slug)) readable.set(slug, can(ctx, 'orders.read', { edition: slug }));
    return readable.get(slug)!;
  };

  return rows.map((r) => {
    const open = canRead(r.editionSlug);
    return {
      orderId: r.orderId,
      orderCode: r.orderCode,
      discountCode: r.discountCode,
      createdAt: r.createdAt.toISOString(),
      paidAt: r.paidAt?.toISOString() ?? null,
      status: r.status,
      counted: (COUNTED_STATUSES as readonly string[]).includes(r.status),
      channel: r.channel,
      editionSlug: r.editionSlug,
      editionTitle: r.editionTitle,
      sessionLabel: r.sessionLabel,
      subtotalCents: r.subtotalCents,
      discountCents: r.discountCents,
      totalCents: r.totalCents,
      customer: open && r.email ? { name: r.name, email: r.email, phone: r.phone } : null,
      operator: r.operator,
      canOpen: open,
    };
  });
}

export type DiscountDetail = {
  discount: DiscountSummary & { createdAt: string };
  usages: UsageRow[];
  /** true se ci sono più utilizzi di quelli mostrati. */
  truncated: boolean;
  /** Utilizzi pagati per edizione e data: "in che occasione". */
  byOccasion: { editionSlug: string; editionTitle: string; sessionLabel: string | null; uses: number; discountCents: number }[];
  canSeeCustomers: boolean;
};

export async function getDiscountUsage(ctx: Ctx, id: string, f: UsageFilters): Promise<DiscountDetail> {
  assertCanView(ctx);
  const [d] = await getDb()
    .select(discountColumns)
    .from(discountsV2)
    .leftJoin(editions, eq(editions.id, discountsV2.editionId))
    .leftJoin(associationMembers, eq(associationMembers.id, discountsV2.memberId))
    .where(eq(discountsV2.id, id));
  if (!d) throw new DomainError('NOT_FOUND', { message: 'Codice sconto non trovato.' });

  const [stats, usages] = await Promise.all([statsByDiscount(f, [id]), listUsages(ctx, id, f, USAGE_LIMIT + 1)]);
  const s = stats.get(id);
  const filtered = hasFilters(f);

  const occasions = new Map<string, DiscountDetail['byOccasion'][number]>();
  for (const u of usages) {
    if (!u.counted) continue;
    const key = `${u.editionSlug}|${u.sessionLabel ?? ''}`;
    const o = occasions.get(key) ?? { editionSlug: u.editionSlug, editionTitle: u.editionTitle, sessionLabel: u.sessionLabel, uses: 0, discountCents: 0 };
    o.uses += 1;
    o.discountCents += u.discountCents;
    occasions.set(key, o);
  }

  return {
    discount: {
      id: d.id,
      code: d.code,
      kind: d.kind,
      value: d.value,
      active: d.active,
      maxUses: d.maxUses,
      validFrom: d.validFrom?.toISOString() ?? null,
      validUntil: d.validUntil?.toISOString() ?? null,
      createdAt: d.createdAt.toISOString(),
      editionSlug: d.editionSlug,
      editionTitle: d.editionTitle,
      member: memberOf(d),
      uses: s?.uses ?? 0,
      discountCents: s?.discountCents ?? 0,
      revenueCents: s?.revenueCents ?? 0,
      lastUsedAt: s?.lastUsedAt?.toISOString() ?? null,
      notCounted: s?.notCounted ?? 0,
      legacyUses: filtered ? 0 : legacyUsesOf(d.usedCount, s?.all ?? 0),
      deletable: d.usedCount === 0 && d.editionStatus !== 'archived',
    },
    usages: usages.slice(0, USAGE_LIMIT),
    truncated: usages.length > USAGE_LIMIT,
    byOccasion: [...occasions.values()].sort((a, b) => b.uses - a.uses),
    canSeeCustomers: can(ctx, 'orders.read'),
  };
}
