import 'server-only';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { EMPTY_FILTERS } from '@/lib/admin/order-filters';
import { COST_CATEGORIES } from '@/lib/costs';
import { formatDateTime, romeDateKey } from '@/lib/dates';
import { BODY_LABELS } from '@/lib/riunioni/statuto';
import { currentYear } from '@/lib/soci/rules';
import { isNoticeActive } from '@/lib/public/site-notice';
import type { TgAgendaRow, TgEditionOption, TgEvent, TgMe, TgOptions, TgSearch, TgToday, TgTodo } from '@/lib/telegram-app/types';
import { getAgenda, getTodo } from '@/server/admin/todo';
import type { Ctx } from '@/server/auth/context-shared';
import { can, canSomewhere, editionPermissions } from '@/server/auth/permissions';
import { getDb } from '@/server/db/client';
import { associationMembers, cashRegisters, cashSessions, membershipFees, ordersV2, quotas } from '@/server/db/schema';
import { getAvailability } from '@/server/domain/catalog';
import { listEditions } from '@/server/domain/editions';
import { ACTIVE_STATUSES, type EditionSummary } from '@/server/domain/editions/types';
import { todayFigures } from '@/server/domain/notifications/reports';
import { methodLabel } from '@/server/domain/stats/csv';
import { SOLD_STATUSES } from '@/server/domain/stats';
import { hasOwnGeminiKey } from '@/server/domain/riunioni/ai';
import { quickNotesInfo } from '@/server/domain/riunioni';
import { currentSiteNotice } from '@/server/domain/site/notice';
import { isMinor } from '@/server/domain/soci';
import { log } from '@/server/log';
import { orderEditions, salesOverview } from './sales';

/*
 * Letture della Mini App Telegram. Ogni riquadro rispetta i permessi dell'utente collegato, come la
 * Panoramica dell'admin (§10.3): chi non può leggere gli ordini non vede incassi né nomi. Poche query
 * aggregate: il database è sul piano gratuito di Neon.
 */

export function permsOf(ctx: Ctx): TgMe['perms'] {
  return {
    orders: canSomewhere(ctx, 'orders.read'),
    members: can(ctx, 'members.manage'),
    content: can(ctx, 'content.edit'),
    costs: canSomewhere(ctx, 'costs.write'),
    catalog: canSomewhere(ctx, 'catalog.edit'),
    photos: can(ctx, 'content.edit') || canSomewhere(ctx, 'photos.moderate'),
  };
}

const me = (ctx: Ctx): TgMe => ({ name: ctx.user?.name ?? 'Telegram', perms: permsOf(ctx) });

async function visibleEditions(ctx: Ctx): Promise<EditionSummary[]> {
  return (await listEditions()).filter((e) => editionPermissions(ctx, e.slug).length > 0);
}

/** Giorno dell'evento: oggi (Roma) è tra il primo e l'ultimo giorno, o l'edizione è "in corso". */
export function isEventDay(e: Pick<EditionSummary, 'status' | 'startsOn' | 'endsOn'>, today: string): boolean {
  if (e.status === 'live') return true;
  if (!e.startsOn) return false;
  return e.startsOn <= today && today <= (e.endsOn ?? e.startsOn);
}

/** L'edizione da mostrare in Oggi: prima quella in corso, poi quella attiva più vicina. */
export function pickEvent(list: EditionSummary[], today: string): EditionSummary | null {
  const active = list.filter((e) => ACTIVE_STATUSES.includes(e.status));
  const score = (e: EditionSummary) => (isEventDay(e, today) ? 0 : e.status === 'published' ? 2 : 1);
  return active.sort((a, b) => score(a) - score(b) || (a.startsOn ?? '9999').localeCompare(b.startsOn ?? '9999'))[0] ?? null;
}

async function eventView(ctx: Ctx, e: EditionSummary, today: string, now: Date): Promise<TgEvent> {
  const money = can(ctx, 'orders.read', { edition: e.slug });
  const totals = money || can(ctx, 'pos.view_totals', { edition: e.slug });
  const seatsEditable = can(ctx, 'catalog.edit', { edition: e.slug });
  const db = getDb();
  const [figures, availability, quotaNames, shifts] = await Promise.all([
    todayFigures(e.id),
    getAvailability(e.id),
    db.select({ id: quotas.id, name: quotas.name }).from(quotas).where(eq(quotas.editionId, e.id)),
    db
      .select({ id: cashSessions.id, name: cashRegisters.name, openedAt: cashSessions.openedAt })
      .from(cashSessions)
      .innerJoin(cashRegisters, eq(cashRegisters.id, cashSessions.registerId))
      .where(and(eq(cashSessions.editionId, e.id), isNull(cashSessions.closedAt)))
      .orderBy(asc(cashRegisters.name)),
  ]);
  const shiftSales = shifts.length
    ? await db
        .select({ shift: ordersV2.cashSessionId, sales: sql<number>`count(*)::int`, cents: sql<number>`coalesce(sum(${ordersV2.totalCents}), 0)::int` })
        .from(ordersV2)
        .where(and(inArray(ordersV2.cashSessionId, shifts.map((s) => s.id)), inArray(ordersV2.status, [...SOLD_STATUSES]), isNull(ordersV2.deletedAt)))
        .groupBy(ordersV2.cashSessionId)
    : [];

  const { stats } = figures;
  const from = now.getTime() - 12 * 3_600_000; // Anche la data cominciata stasera.
  const sessions = stats.bySession
    .filter((s) => s.status !== 'cancelled' && new Date(s.startsAt).getTime() > from)
    .slice(0, 8)
    .map((s) => {
      const used = availability.sessions.find((a) => a.id === s.sessionId)?.used ?? s.sold;
      return { id: s.sessionId, label: s.label, startsAt: s.startsAt, status: s.status, capacity: s.capacity, used, remaining: s.capacity === null ? null : Math.max(0, s.capacity - used), canEdit: seatsEditable };
    });
  const names = new Map(quotaNames.map((q) => [q.id, q.name]));
  const lowStock = availability.quotas
    .filter((q) => names.has(q.id) && q.size > 0 && q.used / q.size >= 0.8)
    .map((q) => ({ name: names.get(q.id)!, used: q.used, size: q.size }))
    .sort((a, b) => b.used / b.size - a.used / a.size);

  const problems: string[] = [];
  for (const s of shifts) if (now.getTime() - s.openedAt.getTime() > 14 * 3_600_000) problems.push(`Cassa ${s.name} aperta dalle ${formatDateTime(s.openedAt)}: manca la chiusura Z?`);
  for (const s of sessions) if (s.capacity !== null && s.remaining === 0 && s.status === 'open') problems.push(`${s.label}: posti finiti ma vendite ancora aperte.`);
  for (const q of lowStock) if (q.used >= q.size) problems.push(`${q.name}: esaurito.`);

  const cashCents = figures.byMethod.reduce((sum, m) => sum + m.cents, 0);
  return {
    slug: e.slug,
    title: e.title,
    status: e.status,
    eventDay: isEventDay(e, today),
    money: money
      ? {
          onlineOrders: figures.online.orders,
          onlineCents: figures.online.cents,
          cashCents,
          cashByMethod: figures.byMethod.map((m) => ({ label: methodLabel(m.method), cents: m.cents })),
          totalCents: stats.totals.grossCents,
          tickets: stats.totals.tickets,
        }
      : null,
    entries: money || can(ctx, 'checkin.stats', { edition: e.slug }) ? { today: figures.entriesToday, total: stats.totals.checkins } : null,
    registers: shifts.map((s) => {
      const x = shiftSales.find((r) => r.shift === s.id);
      return { name: s.name, openedAt: s.openedAt.toISOString(), sales: x?.sales ?? 0, cents: totals ? (x?.cents ?? 0) : null };
    }),
    sessions,
    lowStock,
    problems,
  };
}

export async function loadToday(ctx: Ctx, now = new Date()): Promise<TgToday> {
  const today = romeDateKey(now);
  const editions = await visibleEditions(ctx);
  const picked = pickEvent(editions, today);
  const members = can(ctx, 'members.manage');
  const [event, agenda, sales] = await Promise.all([picked ? eventView(ctx, picked, today, now) : null, members ? getAgenda() : null, salesOverview(ctx, editions, now)]);
  const upcoming = editions
    .filter((e) => e.startsOn && (e.endsOn ?? e.startsOn) >= today && e.status !== 'archived' && e.status !== 'concluded')
    .sort((a, b) => a.startsOn!.localeCompare(b.startsOn!));
  const rows: TgAgendaRow[] = [
    ...upcoming.filter((e) => e.slug !== picked?.slug).slice(0, 4).map((e) => ({ key: `e-${e.slug}`, day: e.startsOn!, title: e.title, detail: 'Edizione', kind: 'edition' as const })),
    ...(agenda?.upcoming ?? []).map((m) => ({ key: `m-${m.id}`, day: romeDateKey(m.startsAt), title: m.title, detail: `${BODY_LABELS[m.body]} · ${formatDateTime(m.startsAt)}`, kind: 'meeting' as const })),
    ...(agenda?.obligations ?? []).map((o) => ({ key: `o-${o.key}`, day: o.due, title: o.title, detail: `Scadenza · ${o.article}`, kind: 'deadline' as const, late: o.due < today })),
  ]
    .sort((a, b) => a.day.localeCompare(b.day))
    .slice(0, 8);
  const otherEvents = editions
    .filter((e) => ACTIVE_STATUSES.includes(e.status) && e.slug !== picked?.slug)
    .slice(0, 4)
    .map((e) => ({ slug: e.slug, title: e.title, status: e.status, startsOn: e.startsOn }));
  return { me: me(ctx), event, otherEvents, agenda: rows, sales };
}

export async function loadTodo(ctx: Ctx, now = new Date()): Promise<TgTodo> {
  const editions = await visibleEditions(ctx);
  const members = can(ctx, 'members.manage');
  const year = currentYear(now);
  const db = getDb();
  const paid = sql`exists (select 1 from ${membershipFees} where ${membershipFees.memberId} = ${associationMembers.id} and ${membershipFees.year} = ${year} and ${membershipFees.status} = 'paid')`;
  const [todo, applications, feesDue, fullSessions] = await Promise.all([
    getTodo(ctx, editions, now),
    members
      ? db
          .select({ id: associationMembers.id, firstName: associationMembers.firstName, lastName: associationMembers.lastName, appliedAt: associationMembers.appliedAt, birthDate: associationMembers.birthDate })
          .from(associationMembers)
          .where(eq(associationMembers.status, 'applied'))
          .orderBy(asc(associationMembers.appliedAt))
          .limit(20)
      : [],
    members
      ? db
          .select({ id: associationMembers.id, firstName: associationMembers.firstName, lastName: associationMembers.lastName, number: associationMembers.number, status: associationMembers.status })
          .from(associationMembers)
          .where(and(inArray(associationMembers.status, ['awaiting_payment', 'admitted']), sql`not ${paid}`))
          .orderBy(sql`${associationMembers.status} = 'admitted'`, asc(associationMembers.lastName), asc(associationMembers.firstName))
      : [],
    nearlyFull(ctx, editions, now),
  ]);
  return {
    // Le voci che hanno un'azione qui sotto non si ripetono come collegamento.
    items: todo.items.filter((i) => i.key !== 'applications').map((i) => ({ key: i.key, text: i.text, href: i.href, urgent: i.urgent })),
    applications: applications.map((m) => ({ id: m.id, name: `${m.firstName} ${m.lastName}`, appliedAt: m.appliedAt.toISOString(), minor: isMinor(m.birthDate, now) })),
    feesDue: feesDue.slice(0, 25).map((m) => ({ id: m.id, name: `${m.firstName} ${m.lastName}`, number: m.number, status: m.status })),
    feesDueTotal: feesDue.length,
    feeYear: year,
    fullSessions,
  };
}

/** Date future delle edizioni attive piene almeno all'80%, dove l'utente può aggiungere posti. */
async function nearlyFull(ctx: Ctx, editions: EditionSummary[], now: Date): Promise<TgTodo['fullSessions']> {
  const list = editions.filter((e) => ['on_sale', 'sold_out', 'live'].includes(e.status) && can(ctx, 'catalog.edit', { edition: e.slug }));
  if (!list.length) return [];
  const { sessions } = await import('@/server/db/schema');
  const rows = await getDb()
    .select({ id: sessions.id, editionId: sessions.editionId, label: sessions.label, capacity: sessions.capacity, status: sessions.status, startsAt: sessions.startsAt })
    .from(sessions)
    .where(and(inArray(sessions.editionId, list.map((e) => e.id)), inArray(sessions.status, ['open', 'closed', 'sold_out']), sql`${sessions.capacity} is not null`, sql`${sessions.startsAt} > ${new Date(now.getTime() - 6 * 3_600_000).toISOString()}::timestamptz`))
    .orderBy(asc(sessions.startsAt));
  if (!rows.length) return [];
  const byEdition = new Map(await Promise.all([...new Set(rows.map((r) => r.editionId))].map(async (id) => [id, await getAvailability(id)] as const)));
  const titles = new Map(list.map((e) => [e.id, e.title]));
  return rows.flatMap((r) => {
    const used = byEdition.get(r.editionId)?.sessions.find((s) => s.id === r.id)?.used ?? 0;
    return r.capacity && used / r.capacity >= 0.8 ? [{ id: r.id, edition: titles.get(r.editionId) ?? '', label: r.label, used, capacity: r.capacity, status: r.status }] : [];
  });
}

const RESENDABLE = new Set(['paid', 'partially_refunded']);

export async function search(ctx: Ctx, qIn: string, now = new Date()): Promise<TgSearch> {
  const q = qIn.trim().slice(0, 100);
  const year = currentYear(now);
  if (q.length < 2) return { orders: [], ordersTotal: 0, members: [], feeYear: year };
  const ordersAllowed = canSomewhere(ctx, 'orders.read');
  const membersAllowed = can(ctx, 'members.manage');
  const [orders, members] = await Promise.all([
    ordersAllowed && q.length >= 3
      ? import('@/server/domain/orders/admin-list').then(({ listOrders }) => listOrders(ctx, null, { ...EMPTY_FILTERS, q }))
      : null,
    membersAllowed ? searchMembers(q, year) : [],
  ]);
  return {
    orders: (orders?.rows ?? []).slice(0, 8).map((o) => ({
      id: o.id,
      code: o.code,
      name: o.customerName,
      edition: o.editionTitle,
      session: o.sessionLabel,
      status: o.status,
      channel: o.channel,
      totalCents: o.totalCents,
      createdAt: o.createdAt,
      tickets: o.tickets,
      checkedIn: o.checkedIn,
      canResend: RESENDABLE.has(o.status) && can(ctx, 'orders.resend', { edition: o.editionSlug }),
    })),
    ordersTotal: orders?.total ?? 0,
    members,
    feeYear: year,
  };
}

/** Soci per nome, cognome, email, telefono, codice fiscale o numero di tessera. */
async function searchMembers(q: string, year: number): Promise<TgSearch['members']> {
  const like = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
  const num = /^\d{1,5}$/.test(q) ? Number(q) : null;
  const db = getDb();
  const rows = await db
    .select({ id: associationMembers.id, number: associationMembers.number, firstName: associationMembers.firstName, lastName: associationMembers.lastName, status: associationMembers.status, email: associationMembers.email })
    .from(associationMembers)
    .where(
      sql`(${associationMembers.firstName} || ' ' || ${associationMembers.lastName}) ilike ${like}
        or (${associationMembers.lastName} || ' ' || ${associationMembers.firstName}) ilike ${like}
        or ${associationMembers.email} ilike ${like} or ${associationMembers.phone} ilike ${like} or ${associationMembers.taxCode} ilike ${like}
        ${num !== null ? sql`or ${associationMembers.number} = ${num}` : sql``}`,
    )
    .orderBy(asc(associationMembers.lastName))
    .limit(8);
  if (!rows.length) return [];
  const fees = await db
    .select({ memberId: membershipFees.memberId, year: membershipFees.year })
    .from(membershipFees)
    .where(and(inArray(membershipFees.memberId, rows.map((r) => r.id)), eq(membershipFees.status, 'paid')));
  return rows.map((r) => {
    const paidYears = fees.filter((f) => f.memberId === r.id).map((f) => f.year).sort((a, b) => b - a);
    return { id: r.id, number: r.number, name: `${r.firstName} ${r.lastName}`, status: r.status, email: r.email, paidYears, paidCurrentYear: paidYears.includes(year) };
  });
}

export async function loadOptions(ctx: Ctx, now = new Date()): Promise<TgOptions> {
  const editions = (await listEditions()).filter((e) => e.status !== 'archived');
  const opt = (e: EditionSummary): TgEditionOption => ({ slug: e.slug, title: e.title, status: e.status });
  // Prima le edizioni attive, poi le altre più recenti.
  const sorted = [...editions].sort((a, b) => Number(ACTIVE_STATUSES.includes(b.status)) - Number(ACTIVE_STATUSES.includes(a.status)) || (b.startsOn ?? '').localeCompare(a.startsOn ?? ''));
  const members = can(ctx, 'members.manage');
  const [notice, notes, gemini, orders] = await Promise.all([
    can(ctx, 'content.edit') ? currentSiteNotice() : null,
    members ? quickNotesInfo(ctx, now) : null,
    members ? hasOwnGeminiKey(ctx) : false,
    orderEditions(ctx, sorted).catch((error) => {
      log.error('Mini App Telegram: edizioni per Nuovo ordine non caricate', { error });
      return [];
    }),
  ]);
  return {
    discountEditions: sorted.filter((e) => e.status !== 'concluded' && can(ctx, 'catalog.edit', { edition: e.slug })).map(opt),
    costEditions: sorted.filter((e) => can(ctx, 'costs.write', { edition: e.slug })).slice(0, 12).map(opt),
    costsGeneral: can(ctx, 'costs.write'),
    photoEditions: sorted.filter((e) => can(ctx, 'content.edit') || can(ctx, 'photos.moderate', { edition: e.slug })).slice(0, 12).map(opt),
    costCategories: [...COST_CATEGORIES],
    notice: notice && isNoticeActive(notice, now.getTime()) ? { text: notice.text, href: notice.href ?? null, tone: notice.tone, until: notice.until, by: notice.by ?? null } : null,
    notes: notes ? { ...notes, canTranscribe: gemini } : null,
    orderEditions: orders,
    canCreateOrders: canSomewhere(ctx, 'orders.edit'),
  };
}

