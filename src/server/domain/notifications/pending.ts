import 'server-only';
import { and, count, eq, gte, inArray, isNull, lt, min, sql } from 'drizzle-orm';
import { formatDate, formatDateTime } from '@/lib/dates';
import { getDb } from '@/server/db/client';
import { cashRegisters, cashSessions, costs, editions, refundsV2 } from '@/server/db/schema';
import { escapeHtml } from './messages';

/*
 * Cose in sospeso (/sospesi e promemoria del lunedì sera): solo titoli di edizioni, nomi di casse,
 * date e conteggi, mai dati dei clienti (§18.11).
 */

export type PendingItems = {
  notConcluded: Array<{ title: string; endedAt: Date }>;
  refunds: Array<{ status: 'requested' | 'approved'; n: number; oldest: Date | null }>;
  openShifts: Array<{ register: string; edition: string; openedAt: Date }>;
  noCosts: Array<{ title: string }>;
};

const DAY = 86_400_000;

export async function pendingItems(now = new Date()): Promise<PendingItems> {
  const db = getDb();
  const ended = sql<Date>`coalesce(${editions.endsAt}, ${editions.startsAt})`;
  const [notConcluded, refunds, openShifts, concluded] = await Promise.all([
    // Edizioni finite da più di un giorno ma non ancora dichiarate concluse.
    db
      .select({ title: editions.title, endedAt: ended })
      .from(editions)
      .where(and(inArray(editions.status, ['published', 'on_sale', 'sold_out', 'live']), lt(ended, new Date(now.getTime() - DAY)))),
    db
      .select({ status: refundsV2.status, n: count(), oldest: min(refundsV2.requestedAt) })
      .from(refundsV2)
      .where(inArray(refundsV2.status, ['requested', 'approved']))
      .groupBy(refundsV2.status),
    // Turni aperti da più di 12 ore: probabilmente qualcuno ha dimenticato la chiusura Z.
    db
      .select({ register: cashRegisters.name, edition: editions.title, openedAt: cashSessions.openedAt })
      .from(cashSessions)
      .innerJoin(cashRegisters, eq(cashRegisters.id, cashSessions.registerId))
      .innerJoin(editions, eq(editions.id, cashSessions.editionId))
      .where(and(isNull(cashSessions.closedAt), lt(cashSessions.openedAt, new Date(now.getTime() - 12 * 3_600_000)))),
    // Edizioni concluse negli ultimi 6 mesi senza nessun costo: il rendiconto sarebbe incompleto.
    db
      .select({ id: editions.id, title: editions.title })
      .from(editions)
      .where(and(eq(editions.status, 'concluded'), gte(editions.concludedAt, new Date(now.getTime() - 183 * DAY)))),
  ]);
  const withCosts = concluded.length
    ? new Set(
        (
          await db
            .select({ editionId: costs.editionId })
            .from(costs)
            .where(and(inArray(costs.editionId, concluded.map((c) => c.id)), isNull(costs.voidedAt)))
            .groupBy(costs.editionId)
        ).map((r) => r.editionId),
      )
    : new Set<string | null>();
  return {
    notConcluded: notConcluded.map((r) => ({ title: r.title, endedAt: new Date(r.endedAt) })),
    refunds: refunds.map((r) => ({ status: r.status as 'requested' | 'approved', n: r.n, oldest: r.oldest })),
    openShifts,
    noCosts: concluded.filter((c) => !withCosts.has(c.id)).map((c) => ({ title: c.title })),
  };
}

export const hasPending = (p: PendingItems) => !!(p.notConcluded.length || p.refunds.length || p.openShifts.length || p.noCosts.length);

export function pendingMessage(p: PendingItems, header = '📋 <b>Cose in sospeso</b>'): string {
  if (!hasPending(p)) return '✅ Nessuna cosa in sospeso.';
  const parts: string[] = [];
  if (p.notConcluded.length) {
    parts.push(`<b>Edizioni finite da dichiarare concluse</b>\n${p.notConcluded.map((e) => `▪️ ${escapeHtml(e.title)} (finita il ${formatDate(e.endedAt, 'short')})`).join('\n')}\n<i>Admin › edizione › Impostazioni › Dichiara conclusa.</i>`);
  }
  if (p.refunds.length) {
    const label = { requested: 'da approvare', approved: 'approvati, da pagare' } as const;
    parts.push(`<b>Rimborsi</b>\n${p.refunds.map((r) => `▪️ ${r.n} ${label[r.status]}${r.oldest ? ` (il più vecchio del ${formatDate(r.oldest, 'short')})` : ''}`).join('\n')}\n<i>Admin › Rimborsi.</i>`);
  }
  if (p.openShifts.length) {
    parts.push(`<b>Turni di cassa ancora aperti</b>\n${p.openShifts.map((s) => `▪️ ${escapeHtml(s.register)} · ${escapeHtml(s.edition)}, aperto ${formatDateTime(s.openedAt)}`).join('\n')}\n<i>Va fatta la chiusura Z dalla cassa, o da admin › Cassa › Turni.</i>`);
  }
  if (p.noCosts.length) {
    parts.push(`<b>Edizioni concluse senza costi inseriti</b>\n${p.noCosts.map((e) => `▪️ ${escapeHtml(e.title)}`).join('\n')}\n<i>Servono per il rendiconto: admin › edizione › Costi.</i>`);
  }
  return `${header}\n\n${parts.join('\n\n')}`;
}

/** Il promemoria parte il lunedì (ora di Roma), una volta a settimana con il cron serale. */
export function isReminderDay(now = new Date()): boolean {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', weekday: 'short' }).format(now) === 'Mon';
}
