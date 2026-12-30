import 'server-only';
import { and, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import { formatMoney } from '@/lib/money';
import type { Ctx } from '@/server/auth/context-shared';
import { can, editionsWith } from '@/server/auth/permissions';
import { getDb } from '@/server/db/client';
import { associationMembers, editions, membershipFees, ordersV2, refundsV2, waitlistEntries } from '@/server/db/schema';

/*
 * "Novità" della campanella: cosa è successo negli ultimi 7 giorni, senza nulla da fare. Il browser
 * ricorda l'ultima apertura e mette in evidenza solo quello che è arrivato dopo. Gli ordini e le
 * iscrizioni alla lista d'attesa sono raggruppati per edizione e giorno, così non diventano centinaia.
 */

export type NewsKind = 'member' | 'order' | 'refund' | 'waitlist';
export type NewsItem = { id: string; kind: NewsKind; /** ISO */ at: string; text: string; href: string };

const DAYS = 7;
const MAX_ITEMS = 25;
const ROME = sql.raw(`'Europe/Rome'`);

export async function getNews(ctx: Ctx, now = new Date()): Promise<NewsItem[]> {
  const db = getDb();
  const since = new Date(now.getTime() - DAYS * 86_400_000);
  const scope = editionsWith(ctx, 'orders.read');
  const editionScope = scope === 'all' ? undefined : scope.length ? inArray(editions.slug, scope) : sql`false`;
  const orders = scope === 'all' || scope.length > 0;
  const members = can(ctx, 'members.manage');

  const day = (col: unknown) => sql<string>`to_char(${col} at time zone ${ROME}, 'YYYY-MM-DD')`;
  const [fees, sold, refunds, waiting] = await Promise.all([
    members
      ? db
          .select({ id: membershipFees.id, at: membershipFees.paidAt, year: membershipFees.year, method: membershipFees.method, firstName: associationMembers.firstName, lastName: associationMembers.lastName })
          .from(membershipFees)
          .innerJoin(associationMembers, eq(associationMembers.id, membershipFees.memberId))
          .where(and(eq(membershipFees.status, 'paid'), gte(membershipFees.paidAt, since)))
          .orderBy(desc(membershipFees.paidAt))
          .limit(MAX_ITEMS)
      : [],
    orders
      ? db
          .select({ slug: editions.slug, title: editions.title, day: day(ordersV2.paidAt), at: sql<string>`max(${ordersV2.paidAt})`, n: sql<number>`count(*)::int`, cents: sql<number>`coalesce(sum(${ordersV2.totalCents}), 0)::int` })
          .from(ordersV2)
          .innerJoin(editions, eq(editions.id, ordersV2.editionId))
          .where(and(eq(ordersV2.channel, 'online'), inArray(ordersV2.status, ['paid', 'partially_refunded', 'refunded']), gte(ordersV2.paidAt, since), isNull(ordersV2.deletedAt), editionScope))
          .groupBy(editions.slug, editions.title, day(ordersV2.paidAt))
      : [],
    orders
      ? db
          .select({ id: refundsV2.id, at: refundsV2.requestedAt, code: ordersV2.code, cents: refundsV2.amountCents, title: editions.title })
          .from(refundsV2)
          .innerJoin(ordersV2, eq(ordersV2.id, refundsV2.orderId))
          .innerJoin(editions, eq(editions.id, ordersV2.editionId))
          .where(and(gte(refundsV2.requestedAt, since), editionScope))
          .orderBy(desc(refundsV2.requestedAt))
          .limit(MAX_ITEMS)
      : [],
    orders
      ? db
          .select({ slug: editions.slug, title: editions.title, day: day(waitlistEntries.createdAt), at: sql<string>`max(${waitlistEntries.createdAt})`, n: sql<number>`count(*)::int`, people: sql<number>`coalesce(sum(${waitlistEntries.people}), 0)::int` })
          .from(waitlistEntries)
          .innerJoin(editions, eq(editions.id, waitlistEntries.editionId))
          .where(and(gte(waitlistEntries.createdAt, since), editionScope))
          .groupBy(editions.slug, editions.title, day(waitlistEntries.createdAt))
      : [],
  ]);

  const iso = (v: Date | string | null) => new Date(v ?? now).toISOString();
  const items: NewsItem[] = [
    ...fees.map((f) => ({
      id: `fee-${f.id}`,
      kind: 'member' as const,
      at: iso(f.at),
      text: `Quota ${f.year} ${f.method === 'cash' ? 'incassata in contanti' : f.method === 'bank_transfer' ? 'pagata con bonifico' : 'pagata online'} · ${f.firstName} ${f.lastName.slice(0, 1)}.`,
      href: '/admin/soci',
    })),
    ...sold.map((o) => ({
      id: `orders-${o.slug}-${o.day}`,
      kind: 'order' as const,
      at: iso(o.at),
      text: `${o.n === 1 ? '1 ordine online' : `${o.n} ordini online`} · ${o.title} · ${formatMoney(o.cents)}`,
      href: `/admin/e/${o.slug}/ordini`,
    })),
    ...refunds.map((r) => ({ id: `refund-${r.id}`, kind: 'refund' as const, at: iso(r.at), text: `Richiesta di rimborso ${r.code} · ${r.title} · ${formatMoney(r.cents)}`, href: '/admin/rimborsi' })),
    ...waiting.map((w) => ({
      id: `waitlist-${w.slug}-${w.day}`,
      kind: 'waitlist' as const,
      at: iso(w.at),
      text: `${w.n === 1 ? '1 iscrizione' : `${w.n} iscrizioni`} alla lista d’attesa (${w.people} ${w.people === 1 ? 'persona' : 'persone'}) · ${w.title}`,
      href: `/admin/e/${w.slug}/m/waitlist`,
    })),
  ];
  return items.sort((a, b) => b.at.localeCompare(a.at)).slice(0, MAX_ITEMS);
}
