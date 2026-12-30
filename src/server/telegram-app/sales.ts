import 'server-only';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { romeDateKey } from '@/lib/dates';
import type { TgOrderEdition, TgSale } from '@/lib/telegram-app/types';
import type { Ctx } from '@/server/auth/context-shared';
import { can } from '@/server/auth/permissions';
import { getDb } from '@/server/db/client';
import { orderLines, ordersV2, products, sessions, ticketsV2 } from '@/server/db/schema';
import { getAvailability } from '@/server/domain/catalog';
import type { EditionSummary } from '@/server/domain/editions/types';
import { orderEditionContext } from '@/server/domain/orders/admin-context';
import { SELLING_STATUSES } from '@/server/domain/orders';
import { SOLD_STATUSES } from '@/server/domain/stats';
import { log } from '@/server/log';

/*
 * "In vendita" della Mini App: per ogni edizione aperta (in vendita, esaurita o in corso) pochi numeri
 * aggregati, come la Panoramica dell'admin. Solo per chi legge gli ordini di quell'edizione.
 * Un ordine conta come venduto quando è pagato (SOLD_STATUSES); il giorno è quello del pagamento a Roma.
 */

export const OPEN_STATUSES = ['on_sale', 'sold_out', 'live'] as const;
const DAYS = 14;
const DAY = 86_400_000;

/** Le ultime `n` date (Roma) fino a oggi compreso, dalla più vecchia. */
export function lastDays(now: Date, n = DAYS): string[] {
  return Array.from({ length: n }, (_, i) => romeDateKey(new Date(now.getTime() - (n - 1 - i) * DAY)));
}

/** Biglietti degli ultimi 7 giorni e dei 7 prima, dalla serie giornaliera di 14. */
export function weekOf(days: number[]): { tickets: number; previous: number } {
  const sum = (a: number[]) => a.reduce((s, n) => s + n, 0);
  return { tickets: sum(days.slice(-7)), previous: sum(days.slice(-14, -7)) };
}

export async function salesOverview(ctx: Ctx, editions: EditionSummary[], now = new Date()): Promise<TgSale[]> {
  const list = editions.filter((e) => (OPEN_STATUSES as readonly string[]).includes(e.status) && can(ctx, 'orders.read', { edition: e.slug }));
  if (!list.length) return [];
  const ids = list.map((e) => e.id);
  const db = getDb();
  const days = lastDays(now);
  const today = days[days.length - 1];
  const soldAt = sql`coalesce(${ordersV2.paidAt}, ${ordersV2.createdAt})`;
  const soldDay = sql<string>`to_char((${soldAt}) at time zone 'Europe/Rome', 'YYYY-MM-DD')`;
  const sold = and(inArray(ordersV2.editionId, ids), inArray(ordersV2.status, [...SOLD_STATUSES]), isNull(ordersV2.deletedAt));

  const [orderRows, pendingRows, ticketRows, dayRows, productRows, sessionRows, availability] = await Promise.all([
    db
      .select({
        id: ordersV2.editionId,
        orders: sql<number>`count(*)::int`,
        cents: sql<number>`coalesce(sum(${ordersV2.totalCents}), 0)::int`,
        posCents: sql<number>`coalesce(sum(${ordersV2.totalCents}) filter (where ${ordersV2.channel} = 'pos'), 0)::int`,
        todayOrders: sql<number>`count(*) filter (where ${soldDay} = ${today})::int`,
        todayCents: sql<number>`coalesce(sum(${ordersV2.totalCents}) filter (where ${soldDay} = ${today}), 0)::int`,
      })
      .from(ordersV2)
      .where(sold)
      .groupBy(ordersV2.editionId),
    db
      .select({ id: ordersV2.editionId, n: sql<number>`count(*)::int` })
      .from(ordersV2)
      .where(and(inArray(ordersV2.editionId, ids), eq(ordersV2.status, 'pending'), isNull(ordersV2.deletedAt)))
      .groupBy(ordersV2.editionId),
    db
      .select({ id: ticketsV2.editionId, n: sql<number>`count(*)::int` })
      .from(ticketsV2)
      .innerJoin(ordersV2, eq(ordersV2.id, ticketsV2.orderId))
      .where(and(sold, eq(ticketsV2.status, 'valid')))
      .groupBy(ticketsV2.editionId),
    db
      .select({
        id: ticketsV2.editionId,
        day: soldDay,
        n: sql<number>`count(*)::int`,
      })
      .from(ticketsV2)
      .innerJoin(ordersV2, eq(ordersV2.id, ticketsV2.orderId))
      .where(and(sold, eq(ticketsV2.status, 'valid'), sql`${soldAt} >= ${new Date(now.getTime() - (DAYS + 1) * DAY).toISOString()}::timestamptz`))
      .groupBy(ticketsV2.editionId, soldDay),
    db
      .select({
        id: ordersV2.editionId,
        name: products.name,
        kind: products.kind,
        quantity: sql<number>`coalesce(sum(${orderLines.quantity}), 0)::int`,
        cents: sql<number>`coalesce(sum(${orderLines.totalCents}), 0)::int`,
      })
      .from(orderLines)
      .innerJoin(ordersV2, eq(ordersV2.id, orderLines.orderId))
      .innerJoin(products, eq(products.id, orderLines.productId))
      .where(sold)
      .groupBy(ordersV2.editionId, products.id, products.name, products.kind, products.sort)
      .orderBy(asc(products.sort), asc(products.name)),
    db
      .select({
        id: sessions.id,
        editionId: sessions.editionId,
        label: sessions.label,
        startsAt: sessions.startsAt,
        status: sessions.status,
        capacity: sessions.capacity,
      })
      .from(sessions)
      .where(inArray(sessions.editionId, ids))
      .orderBy(asc(sessions.startsAt), asc(sessions.sort)),
    Promise.all(list.map((e) => getAvailability(e.id))),
  ]);

  return list
    .map((e, i) => {
      const o = orderRows.find((r) => r.id === e.id);
      const series = days.map((d) => dayRows.find((r) => r.id === e.id && r.day === d)?.n ?? 0);
      const used = new Map(availability[i].sessions.map((s) => [s.id, s.used]));
      const own = sessionRows.filter((s) => s.editionId === e.id && s.status !== 'cancelled');
      const limited = own.filter((s) => s.capacity !== null && s.status !== 'postponed');
      return {
        slug: e.slug,
        title: e.title,
        status: e.status,
        startsOn: e.startsOn,
        tickets: ticketRows.find((r) => r.id === e.id)?.n ?? 0,
        orders: o?.orders ?? 0,
        cents: o?.cents ?? 0,
        onlineCents: (o?.cents ?? 0) - (o?.posCents ?? 0),
        posCents: o?.posCents ?? 0,
        pending: pendingRows.find((r) => r.id === e.id)?.n ?? 0,
        today: {
          orders: o?.todayOrders ?? 0,
          tickets: series[series.length - 1],
          cents: o?.todayCents ?? 0,
        },
        week: weekOf(series),
        days: series,
        capacity: limited.length ? limited.reduce((s, x) => s + (x.capacity ?? 0), 0) : null,
        sessions: own.slice(0, 12).map((s) => ({
          id: s.id,
          label: s.label,
          startsAt: s.startsAt.toISOString(),
          status: s.status,
          capacity: s.capacity,
          used: used.get(s.id) ?? 0,
        })),
        products: productRows
          .filter((r) => r.id === e.id)
          .map(({ name, kind, quantity, cents }) => ({
            name,
            kind,
            quantity,
            cents,
          })),
      };
    })
    .sort((a, b) => b.today.tickets - a.today.tickets || (a.startsOn ?? '9999').localeCompare(b.startsOn ?? '9999'));
}

/** Edizioni in cui l'utente può creare ordini (orders.edit), con date, posti rimasti e prodotti. */
export async function orderEditions(ctx: Ctx, editions: EditionSummary[]): Promise<TgOrderEdition[]> {
  const list = editions.filter((e) => SELLING_STATUSES.admin.includes(e.status) && can(ctx, 'orders.edit', { edition: e.slug })).slice(0, 6);
  const out = await Promise.all(
    list.map(async (e) => {
      // Un'edizione che non si carica non toglie le altre (né il resto di Crea).
      const loaded = await Promise.all([orderEditionContext(ctx, e.slug), getAvailability(e.id)]).catch((error) => {
        log.error('Mini App Telegram: edizione non caricata per Nuovo ordine', { edition: e.slug, error });
        return null;
      });
      if (!loaded) return null;
      const [c, availability] = loaded;
      if (!c.can.create) return null;
      const remaining = new Map(availability.sessions.map((s) => [s.id, s.remaining]));
      return {
        id: c.edition.id,
        slug: c.edition.slug,
        title: c.edition.title,
        paylink: c.can.paylink && SELLING_STATUSES.paylink.includes(e.status),
        canSendTickets: c.can.resend,
        sessions: c.sessions.filter((s) => s.status !== 'cancelled' && s.status !== 'postponed').map((s) => ({ ...s, remaining: remaining.get(s.id) ?? null })),
        // L'"Altro" a prezzo libero della cassa (0 €) non si vende da qui.
        products: c.products.filter((p) => p.priceCents > 0 || p.kind === 'ticket').sort((a, b) => Number(b.kind === 'ticket') - Number(a.kind === 'ticket')),
      } satisfies TgOrderEdition;
    }),
  );
  return out.filter((x): x is TgOrderEdition => x !== null);
}
