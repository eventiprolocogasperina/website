import 'server-only';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { currentYear } from '@/lib/soci/rules';
import { getDb } from '@/server/db/client';
import { associationMembers, cashSessions, membershipFees, ordersV2, sessions, ticketsV2 } from '@/server/db/schema';
import { SOLD_STATUSES } from '@/server/domain/stats';

/*
 * Numeri della Panoramica dell'associazione (/admin). Pochi conteggi aggregati, nessuna riga di
 * ordine: la pagina si apre spesso e il database è sul piano gratuito di Neon.
 * Le funzioni non controllano i permessi: la pagina chiama solo quelle che l'utente può vedere.
 */

const DAY = 86_400_000;

/** Ordini venduti (tutti i canali) negli ultimi 7 giorni e nei 7 prima, sulle edizioni indicate. */
export async function ordersLastWeek(editionIds: string[], now = new Date()): Promise<{ current: number; previous: number }> {
  if (editionIds.length === 0) return { current: 0, previous: 0 };
  const week = new Date(now.getTime() - 7 * DAY);
  const twoWeeks = new Date(now.getTime() - 14 * DAY);
  const soldAt = sql`coalesce(${ordersV2.paidAt}, ${ordersV2.createdAt})`;
  const [row] = await getDb()
    .select({
      current: sql<number>`count(*) filter (where ${soldAt} >= ${week.toISOString()}::timestamptz)::int`,
      previous: sql<number>`count(*) filter (where ${soldAt} < ${week.toISOString()}::timestamptz)::int`,
    })
    .from(ordersV2)
    .where(and(inArray(ordersV2.editionId, editionIds), inArray(ordersV2.status, [...SOLD_STATUSES]), isNull(ordersV2.deletedAt), sql`${soldAt} >= ${twoWeeks.toISOString()}::timestamptz`));
  return { current: row?.current ?? 0, previous: row?.previous ?? 0 };
}

export type MembersOverview = {
  year: number;
  inGoodStanding: number;
  admitted: number;
  /** Ammessi senza la quota dell'anno. */
  toRenew: number;
  applied: number;
  awaitingPayment: number;
  latest: Array<{ id: string; name: string; status: string; at: string }>;
};

export async function membersOverview(now = new Date()): Promise<MembersOverview> {
  const db = getDb();
  const year = currentYear(now);
  const paid = sql`exists (select 1 from ${membershipFees} where ${membershipFees.memberId} = ${associationMembers.id} and ${membershipFees.year} = ${year} and ${membershipFees.status} = 'paid')`;
  const [[c], latest] = await Promise.all([
    db
      .select({
        admitted: sql<number>`count(*) filter (where ${associationMembers.status} = 'admitted')::int`,
        inGoodStanding: sql<number>`count(*) filter (where ${associationMembers.status} = 'admitted' and ${paid})::int`,
        applied: sql<number>`count(*) filter (where ${associationMembers.status} = 'applied')::int`,
        awaitingPayment: sql<number>`count(*) filter (where ${associationMembers.status} = 'awaiting_payment')::int`,
      })
      .from(associationMembers),
    db
      .select({ id: associationMembers.id, firstName: associationMembers.firstName, lastName: associationMembers.lastName, status: associationMembers.status, appliedAt: associationMembers.appliedAt, admittedAt: associationMembers.admittedAt })
      .from(associationMembers)
      .where(inArray(associationMembers.status, ['applied', 'admitted']))
      .orderBy(desc(sql`coalesce(${associationMembers.admittedAt}, ${associationMembers.appliedAt})`))
      .limit(5),
  ]);
  return {
    year,
    admitted: c.admitted,
    inGoodStanding: c.inGoodStanding,
    toRenew: c.admitted - c.inGoodStanding,
    applied: c.applied,
    awaitingPayment: c.awaitingPayment,
    latest: latest.map((m) => ({ id: m.id, name: `${m.firstName} ${m.lastName}`, status: m.status, at: (m.admittedAt ?? m.appliedAt).toISOString() })),
  };
}

export type EditionPulse = { sold: number; capacity: number | null; openRegisters: number };

/** Per ogni edizione: biglietti validi venduti, capienza delle date non annullate, casse aperte ora. */
export async function editionsPulse(editionIds: string[]): Promise<Map<string, EditionPulse>> {
  const out = new Map<string, EditionPulse>(editionIds.map((id) => [id, { sold: 0, capacity: null, openRegisters: 0 }]));
  if (editionIds.length === 0) return out;
  const db = getDb();
  const [sold, caps, registers] = await Promise.all([
    db
      .select({ id: ticketsV2.editionId, n: sql<number>`count(*)::int` })
      .from(ticketsV2)
      .innerJoin(ordersV2, eq(ordersV2.id, ticketsV2.orderId))
      .where(and(inArray(ticketsV2.editionId, editionIds), eq(ticketsV2.status, 'valid'), inArray(ordersV2.status, [...SOLD_STATUSES]), isNull(ordersV2.deletedAt)))
      .groupBy(ticketsV2.editionId),
    db
      .select({ id: sessions.editionId, cap: sql<number | null>`sum(${sessions.capacity})::int`, limited: sql<number>`count(${sessions.capacity})::int` })
      .from(sessions)
      .where(and(inArray(sessions.editionId, editionIds), sql`${sessions.status} not in ('cancelled', 'postponed')`))
      .groupBy(sessions.editionId),
    db
      .select({ id: cashSessions.editionId, n: sql<number>`count(*)::int` })
      .from(cashSessions)
      .where(and(inArray(cashSessions.editionId, editionIds), isNull(cashSessions.closedAt)))
      .groupBy(cashSessions.editionId),
  ]);
  for (const r of sold) out.get(r.id)!.sold = r.n;
  for (const r of caps) if (r.limited > 0) out.get(r.id)!.capacity = r.cap;
  for (const r of registers) out.get(r.id)!.openRegisters = r.n;
  return out;
}
