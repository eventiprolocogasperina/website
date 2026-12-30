import 'server-only';
import { and, asc, count, desc, eq, gte, lt, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { addDaysToKey, formatDate, formatDateTime, romeDateKey } from '@/lib/dates';
import { admittedLongEnough, assemblyQuorum, BODY_LABELS, convocationDeadline, deadlineState, yearlyObligations, type MeetingBody } from '@/lib/riunioni/statuto';
import type { Ctx } from '@/server/auth/context-shared';
import { can } from '@/server/auth/permissions';
import { getDb } from '@/server/db/client';
import { associationMembers, meetings, membershipFees, siteSettings, type AgendaItem } from '@/server/db/schema';
import { audit } from '@/server/domain/audit';
import { DomainError } from '@/server/domain/errors';
import { saveBoardPost } from '@/server/domain/soci/board';

/* Calendario delle riunioni (assemblea e Consiglio), convocazioni e verbali. Permesso `members.manage`. */

export const assertManage = (ctx: Ctx) => {
  if (!can(ctx, 'members.manage')) throw new DomainError('FORBIDDEN');
};

export type MeetingRow = typeof meetings.$inferSelect;

const KEY_TEMPLATE = 'riunioni.template';
const KEY_ELECTED = 'riunioni.board_elected_on';

/**
 * Modello di verbale PROPOSTO (Niccolo non ne ha ancora mandato uno). I segnaposto tra parentesi
 * quadre li riempie chi scrive, o Claude dalla bozza.
 */
export const DEFAULT_TEMPLATE = `VERBALE DI [ASSEMBLEA DEI SOCI / RIUNIONE DEL CONSIGLIO DIRETTIVO]
Pro Loco di Gasperina APS – Via R. Milano snc, Gasperina – C.F. 99330790793

Il giorno [data in lettere], alle ore [ora], presso [luogo], si è riunita in [prima/seconda] convocazione [l’Assemblea dei soci / il Consiglio direttivo] della Pro Loco di Gasperina APS, convocata con avviso del [data dell’avviso] inviato [mezzo], per discutere e deliberare sul seguente

ORDINE DEL GIORNO
1. [punto]
2. [punto]

Presiede la riunione [nome], in qualità di [Presidente / Vice Presidente], che chiama a fungere da segretario [nome].

Il Presidente constata e fa constatare che:
- sono presenti [numero] [soci aventi diritto di voto, di cui [numero] per delega / consiglieri su 8: elenco];
- sono assenti giustificati: [elenco];
- [eventuali invitati senza diritto di voto, art. 9.7];
e dichiara la riunione validamente costituita ai sensi dell’art. [7.9 / 8.14] dello statuto.

Si passa alla trattazione dell’ordine del giorno.

1. [Titolo del punto]
[Sintesi della discussione e degli interventi.]
Delibera: [testo della delibera]. Votazione: favorevoli [n], contrari [n], astenuti [n]. [Approvata / Respinta].

[… un paragrafo per ogni punto …]

Esauriti i punti all’ordine del giorno e non essendovi altro da deliberare, il Presidente dichiara chiusa la riunione alle ore [ora].

Letto, approvato e sottoscritto.

Il Presidente                                  Il Segretario
[nome]                                          [nome]`;

async function getSetting(key: string): Promise<string | null> {
  const [row] = await getDb().select({ value: siteSettings.value }).from(siteSettings).where(eq(siteSettings.key, key));
  return row?.value ?? null;
}

export type RiunioniSettings = { template: string; templateIsDefault: boolean; boardElectedOn: string | null };

export async function getRiunioniSettings(ctx: Ctx): Promise<RiunioniSettings> {
  assertManage(ctx);
  const [template, elected] = await Promise.all([getSetting(KEY_TEMPLATE), getSetting(KEY_ELECTED)]);
  return { template: template || DEFAULT_TEMPLATE, templateIsDefault: !template, boardElectedOn: elected };
}

export const SettingsInput = z.object({
  template: z.string().trim().max(20000).nullish(),
  boardElectedOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Data non valida.')
    .nullish()
    .or(z.literal('')),
});

export async function saveRiunioniSettings(ctx: Ctx, input: z.input<typeof SettingsInput>): Promise<void> {
  assertManage(ctx);
  const data = SettingsInput.parse(input);
  const db = getDb();
  const put = async (key: string, value: string | null) => {
    if (!value) return db.delete(siteSettings).where(eq(siteSettings.key, key));
    await db.insert(siteSettings).values({ key, value }).onConflictDoUpdate({ target: siteSettings.key, set: { value, updatedAt: sql`CURRENT_TIMESTAMP` } });
  };
  const template = data.template && data.template !== DEFAULT_TEMPLATE ? data.template : null;
  await put(KEY_TEMPLATE, template);
  await put(KEY_ELECTED, data.boardElectedOn || null);
  await audit(db, ctx, 'meetings.settings_saved', { entityType: 'setting', entityId: 'riunioni', after: { customTemplate: !!template, boardElectedOn: data.boardElectedOn || null } });
}

export type CalendarData = {
  meetings: Array<Pick<MeetingRow, 'id' | 'body' | 'status' | 'title' | 'location' | 'urgent'> & { startsAt: string; convenedAt: string | null; sendBy: string; article: string; agendaCount: number; hasMinutes: boolean; minutesApproved: boolean }>;
  obligations: ReturnType<typeof yearlyObligations>;
  year: number;
  boardElectedOn: string | null;
};

export async function getCalendar(ctx: Ctx, year: number): Promise<CalendarData> {
  assertManage(ctx);
  const db = getDb();
  const rows = await db.select().from(meetings).orderBy(desc(meetings.startsAt)).limit(300);
  const inYear = (d: Date) => d.getFullYear() === year;
  const boardMeetings = rows.filter((r) => r.body === 'board' && r.status !== 'cancelled' && inYear(r.startsAt)).length;
  const budgetAssembly = rows
    .filter((r) => r.body === 'assembly' && r.status !== 'cancelled' && inYear(r.startsAt) && r.startsAt.getMonth() < 4)
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())[0];
  const elected = await getSetting(KEY_ELECTED);
  return {
    year,
    boardElectedOn: elected,
    obligations: yearlyObligations(year, { boardMeetings, budgetAssemblyOn: budgetAssembly ? budgetAssembly.startsAt.toISOString().slice(0, 10) : null, boardElectedOn: elected }),
    meetings: rows.map((r) => {
      const d = convocationDeadline(r.body, r.startsAt, { urgent: r.urgent });
      return {
        id: r.id,
        body: r.body,
        status: r.status,
        title: r.title,
        location: r.location,
        urgent: r.urgent,
        startsAt: r.startsAt.toISOString(),
        convenedAt: r.convenedAt?.toISOString() ?? null,
        sendBy: d.sendBy,
        article: d.article,
        agendaCount: r.agenda.length,
        hasMinutes: !!r.minutes,
        minutesApproved: !!r.minutesApprovedAt,
      };
    }),
  };
}

export async function getMeeting(ctx: Ctx, id: string): Promise<MeetingRow> {
  assertManage(ctx);
  const [row] = await getDb().select().from(meetings).where(eq(meetings.id, z.uuid().parse(id)));
  if (!row) throw new DomainError('NOT_FOUND');
  return row;
}

/** Soci con diritto di voto alla data: ammessi da almeno 3 mesi e con la quota dell'anno pagata (art. 7.1). */
export async function countVoters(at: Date): Promise<{ voters: number; admitted: number }> {
  const db = getDb();
  const year = at.getFullYear();
  const admitted = await db
    .select({ id: associationMembers.id, admittedAt: associationMembers.admittedAt })
    .from(associationMembers)
    .where(eq(associationMembers.status, 'admitted'));
  const paid = new Set(
    (await db.select({ memberId: membershipFees.memberId }).from(membershipFees).where(and(eq(membershipFees.year, year), eq(membershipFees.status, 'paid')))).map((r) => r.memberId),
  );
  const voters = admitted.filter((m) => m.admittedAt && admittedLongEnough(m.admittedAt, at) && paid.has(m.id)).length;
  return { voters, admitted: admitted.length };
}

export type MeetingContext = {
  voters: number;
  admitted: number;
  quorum: ReturnType<typeof assemblyQuorum> | null;
  pendingApplications: number;
  previousBoard: { id: string; title: string; startsAt: string; minutesApproved: boolean } | null;
  ruleItems: AgendaItem[];
};

/** Punti che lo statuto rende necessari o molto probabili, calcolati senza Claude. */
export async function meetingContext(ctx: Ctx, m: MeetingRow): Promise<MeetingContext> {
  assertManage(ctx);
  const db = getDb();
  const { voters, admitted } = await countVoters(m.startsAt);
  const [{ n: pendingApplications }] = await db.select({ n: count() }).from(associationMembers).where(eq(associationMembers.status, 'applied'));
  const [prev] = await db
    .select({ id: meetings.id, title: meetings.title, startsAt: meetings.startsAt, minutesApprovedAt: meetings.minutesApprovedAt })
    .from(meetings)
    .where(and(eq(meetings.body, m.body), lt(meetings.startsAt, m.startsAt), ne(meetings.status, 'cancelled'), ne(meetings.id, m.id)))
    .orderBy(desc(meetings.startsAt))
    .limit(1);
  const items: AgendaItem[] = [];
  if (m.body === 'board') {
    if (prev && !prev.minutesApprovedAt) items.push({ title: `Approvazione del verbale della seduta del ${formatDateTime(prev.startsAt)}`, article: 'art. 8.16', source: 'rule' });
    if (pendingApplications > 0) items.push({ title: `Domande di ammissione di nuovi soci (${pendingApplications} in attesa)`, article: 'art. 3.6, 3.9', source: 'rule', note: 'Il rigetto va motivato e comunicato entro 60 giorni.' });
    const month = m.startsAt.getMonth();
    if (month <= 3) items.push({ title: `Predisposizione del bilancio di esercizio ${m.startsAt.getFullYear() - 1} e convocazione dell’assemblea per l’approvazione`, article: 'art. 8.3, 7.4, 16.2', source: 'rule' });
  } else {
    const month = m.startsAt.getMonth();
    if (month <= 3) items.push({ title: `Approvazione del bilancio di esercizio ${m.startsAt.getFullYear() - 1}`, article: 'art. 7.6, 7.8, 16.2', source: 'rule' });
  }
  items.push({ title: 'Varie ed eventuali', source: 'rule', note: 'Solo comunicazioni: si delibera solo sui punti scritti nell’avviso.' });
  return {
    voters,
    admitted,
    quorum: m.body === 'assembly' ? assemblyQuorum(voters) : null,
    pendingApplications,
    previousBoard: prev && m.body === 'board' ? { id: prev.id, title: prev.title, startsAt: prev.startsAt.toISOString(), minutesApproved: !!prev.minutesApprovedAt } : null,
    ruleItems: items,
  };
}

const AgendaSchema = z
  .array(z.object({ title: z.string().trim().min(2).max(300), note: z.string().trim().max(1000).nullish(), article: z.string().trim().max(60).nullish(), source: z.enum(['manual', 'rule', 'claude', 'gemini']).nullish() }))
  .max(40);

export const MeetingInput = z
  .object({
    id: z.uuid().nullish(),
    body: z.enum(['assembly', 'board']),
    title: z.string().trim().min(3, 'Scrivi un titolo.').max(160),
    startsAt: z.string().datetime({ offset: true }),
    secondCallAt: z.string().datetime({ offset: true }).nullish(),
    location: z.string().trim().max(200).nullish(),
    urgent: z.boolean().default(false),
    topics: z.string().trim().max(8000).nullish(),
    agenda: AgendaSchema.default([]),
    attendees: z.string().trim().max(8000).nullish(),
    notes: z.string().trim().max(30000).nullish(),
    minutes: z.string().trim().max(60000).nullish(),
    status: z.enum(['proposed', 'convened', 'held', 'cancelled']).nullish(),
  })
  .refine((d) => !d.secondCallAt || Date.parse(d.secondCallAt) > Date.parse(d.startsAt), { message: 'La seconda convocazione va dopo la prima.', path: ['secondCallAt'] });

export async function saveMeeting(ctx: Ctx, input: z.input<typeof MeetingInput>): Promise<{ id: string }> {
  assertManage(ctx);
  const d = MeetingInput.parse(input);
  const db = getDb();
  const values = {
    body: d.body,
    title: d.title,
    startsAt: new Date(d.startsAt),
    secondCallAt: d.body === 'assembly' && d.secondCallAt ? new Date(d.secondCallAt) : null,
    location: d.location || null,
    urgent: d.body === 'board' ? d.urgent : false,
    topics: d.topics || null,
    agenda: d.agenda.map((a) => ({ title: a.title, note: a.note || null, article: a.article || null, source: a.source ?? 'manual' })),
    attendees: d.attendees || null,
    notes: d.notes || null,
    minutes: d.minutes || null,
    updatedAt: new Date(),
  };
  if (d.id) {
    const [before] = await db.select({ approved: meetings.minutesApprovedAt, minutes: meetings.minutes }).from(meetings).where(eq(meetings.id, d.id));
    if (!before) throw new DomainError('NOT_FOUND');
    if (before.approved && (values.minutes ?? null) !== (before.minutes ?? null)) throw new DomainError('CONFLICT', { message: 'Il verbale è già approvato: per cambiarlo togli prima l’approvazione.' });
    await db
      .update(meetings)
      .set({ ...values, ...(d.status ? { status: d.status } : {}) })
      .where(eq(meetings.id, d.id));
    await audit(db, ctx, 'meetings.updated', { entityType: 'meeting', entityId: d.id, after: { body: d.body, title: d.title, startsAt: d.startsAt, status: d.status ?? null } });
    return { id: d.id };
  }
  // Appunti mandati dalla Mini App Telegram quando non c'era una riunione in programma: entrano qui.
  const waiting = await takePendingNotes();
  if (waiting.length) values.topics = [values.topics, ...waiting.map(noteLine)].filter(Boolean).join('\n');
  const [row] = await db
    .insert(meetings)
    .values({ ...values, status: d.status ?? 'proposed', createdBy: ctx.user?.id ?? null })
    .returning({ id: meetings.id });
  await audit(db, ctx, 'meetings.created', { entityType: 'meeting', entityId: row.id, after: { body: d.body, title: d.title, startsAt: d.startsAt } });
  return row;
}

/** Segna (o toglie) la data in cui l'avviso è stato inviato davvero. */
export async function markConvened(ctx: Ctx, id: string, sentOn: string | null): Promise<void> {
  assertManage(ctx);
  const m = await getMeeting(ctx, id);
  const at = sentOn ? new Date(z.string().datetime({ offset: true }).parse(sentOn)) : null;
  await getDb()
    .update(meetings)
    .set({ convenedAt: at, status: at ? (m.status === 'proposed' ? 'convened' : m.status) : m.status === 'convened' ? 'proposed' : m.status, updatedAt: new Date() })
    .where(eq(meetings.id, m.id));
  await audit(getDb(), ctx, 'meetings.convened', { entityType: 'meeting', entityId: m.id, after: { convenedAt: at?.toISOString() ?? null } });
}

export async function setMinutesApproved(ctx: Ctx, id: string, approved: boolean): Promise<void> {
  assertManage(ctx);
  const m = await getMeeting(ctx, id);
  if (approved && !m.minutes) throw new DomainError('VALIDATION', { message: 'Scrivi prima il verbale.' });
  await getDb()
    .update(meetings)
    .set({ minutesApprovedAt: approved ? new Date() : null, status: approved ? 'held' : m.status, updatedAt: new Date() })
    .where(eq(meetings.id, m.id));
  await audit(getDb(), ctx, approved ? 'meetings.minutes_approved' : 'meetings.minutes_unapproved', { entityType: 'meeting', entityId: m.id });
}

export async function deleteMeeting(ctx: Ctx, id: string): Promise<void> {
  assertManage(ctx);
  const m = await getMeeting(ctx, id);
  if (m.minutesApprovedAt) throw new DomainError('CONFLICT', { message: 'Una riunione con verbale approvato non si elimina: segnala come annullata.' });
  await getDb().delete(meetings).where(eq(meetings.id, m.id));
  await audit(getDb(), ctx, 'meetings.deleted', { entityType: 'meeting', entityId: m.id, before: { title: m.title, startsAt: m.startsAt.toISOString() } });
}

/** Testo dell'avviso di convocazione, con tutto ciò che lo statuto chiede (art. 7.4 / 8.9). */
export function convocationText(m: Pick<MeetingRow, 'body' | 'startsAt' | 'secondCallAt' | 'location' | 'agenda' | 'urgent'>): string {
  const when = (d: Date) => new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', dateStyle: 'full', timeStyle: 'short' }).format(d);
  const lines: string[] = [];
  if (m.body === 'assembly') {
    lines.push(
      'Su delibera del Consiglio direttivo, i soci della Pro Loco di Gasperina APS sono convocati in assemblea:',
      `- in prima convocazione ${when(m.startsAt)}`,
      m.secondCallAt ? `- in seconda convocazione ${when(m.secondCallAt)}` : '- in seconda convocazione: [DA INDICARE, obbligatoria]',
      `presso ${m.location || '[LUOGO]'}, per discutere e deliberare sul seguente ordine del giorno:`,
    );
  } else {
    lines.push(`${m.urgent ? 'Con convocazione d’urgenza, il' : 'Il'} Consiglio direttivo della Pro Loco di Gasperina APS è convocato ${when(m.startsAt)} presso ${m.location || '[LUOGO]'}, con il seguente ordine del giorno:`);
  }
  m.agenda.forEach((a, i) => lines.push(`${i + 1}. ${a.title}`));
  if (!m.agenda.length) lines.push('1. [ORDINE DEL GIORNO]');
  if (m.body === 'assembly') {
    lines.push(
      '',
      'Votano i soci iscritti da almeno 3 mesi nel libro soci e in regola con la quota dell’anno (art. 7.1). Chi non può partecipare può delegare per iscritto un altro socio con diritto di voto, anche dall’area soci; ogni socio presente può avere una sola delega (art. 7.3).',
    );
  }
  lines.push('', 'Il Presidente');
  return lines.join('\n');
}

/** Pubblica (o aggiorna) la convocazione nella bacheca soci. Nessuna email: quella resta il pulsante della bacheca. */
export async function publishConvocation(ctx: Ctx, id: string): Promise<{ postId: string }> {
  assertManage(ctx);
  const m = await getMeeting(ctx, id);
  if (m.body !== 'assembly') throw new DomainError('VALIDATION', { message: 'In bacheca vanno solo le assemblee: il Consiglio si convoca per email ai consiglieri.' });
  if (!m.secondCallAt) throw new DomainError('VALIDATION', { message: 'Indica la seconda convocazione: lo statuto la chiede nell’avviso (art. 7.4).' });
  if (!m.agenda.length) throw new DomainError('VALIDATION', { message: 'Scrivi l’ordine del giorno.' });
  const { id: postId } = await saveBoardPost(ctx, { id: m.convocationPostId, kind: 'meeting', title: m.title, body: convocationText(m), meetingAt: m.startsAt.toISOString(), location: m.location, publish: true }, null);
  await getDb().update(meetings).set({ convocationPostId: postId, updatedAt: new Date() }).where(eq(meetings.id, m.id));
  return { postId };
}

/** Pubblica il verbale approvato dell'assemblea nella bacheca (art. 7.11: consultabile da tutti i soci). */
export async function publishMinutes(ctx: Ctx, id: string): Promise<{ postId: string }> {
  assertManage(ctx);
  const m = await getMeeting(ctx, id);
  if (!m.minutes || !m.minutesApprovedAt) throw new DomainError('VALIDATION', { message: 'Pubblica solo un verbale approvato.' });
  const { id: postId } = await saveBoardPost(ctx, { id: m.minutesPostId, kind: 'minutes', title: `Verbale: ${m.title}`, body: m.minutes, publish: true }, null);
  await getDb().update(meetings).set({ minutesPostId: postId, updatedAt: new Date() }).where(eq(meetings.id, m.id));
  return { postId };
}

/** Le ultime riunioni dello stesso organo, per dare contesto a Claude (solo titoli e punti, niente nomi). */
export async function recentAgendas(body: MeetingBody, before: Date, limit = 4) {
  return getDb()
    .select({ title: meetings.title, startsAt: meetings.startsAt, agenda: meetings.agenda })
    .from(meetings)
    .where(and(eq(meetings.body, body), lt(meetings.startsAt, before), ne(meetings.status, 'cancelled')))
    .orderBy(desc(meetings.startsAt))
    .limit(limit);
}

export async function upcomingMeetings(from: Date) {
  return getDb().select({ id: meetings.id, body: meetings.body, title: meetings.title, startsAt: meetings.startsAt }).from(meetings).where(and(gte(meetings.startsAt, from), ne(meetings.status, 'cancelled'))).orderBy(asc(meetings.startsAt)).limit(5);
}

export { BODY_LABELS };

export type RiunioniAgenda = {
  /** Riunioni dei prossimi 60 giorni. */
  upcoming: Array<{ id: string; body: MeetingBody; title: string; startsAt: string }>;
  /** Avvisi non ancora segnati come inviati, con l'invio entro 7 giorni o già in ritardo. */
  toConvene: Array<{ id: string; title: string; sendBy: string; late: boolean }>;
  /** Riunioni degli ultimi 6 mesi già passate e non annullate, senza verbale approvato. */
  toMinute: Array<{ id: string; title: string; startsAt: string }>;
  /** Scadenze dello statuto o di legge nei prossimi 45 giorni (o già passate) non ancora fatte. */
  obligations: Array<{ key: string; title: string; due: string; article: string }>;
};

/**
 * Riepilogo per la Panoramica e la campanella. Non controlla i permessi: chi lo chiama mostra il
 * risultato solo a chi ha `members.manage`.
 */
export async function riunioniAgenda(now = new Date()): Promise<RiunioniAgenda> {
  const db = getDb();
  const today = romeDateKey(now);
  const year = Number(today.slice(0, 4));
  const from = new Date(Math.min(Date.UTC(year, 0, 1), now.getTime() - 183 * 86_400_000));
  const [rows, elected] = await Promise.all([
    db
      .select({ id: meetings.id, body: meetings.body, status: meetings.status, title: meetings.title, startsAt: meetings.startsAt, urgent: meetings.urgent, convenedAt: meetings.convenedAt, minutesApprovedAt: meetings.minutesApprovedAt })
      .from(meetings)
      .where(and(gte(meetings.startsAt, from), ne(meetings.status, 'cancelled')))
      .orderBy(asc(meetings.startsAt))
      .limit(200),
    getSetting(KEY_ELECTED),
  ]);
  const t = now.getTime();
  const inYear = rows.filter((r) => r.startsAt.getFullYear() === year);
  const budgetAssembly = inYear.find((r) => r.body === 'assembly' && r.startsAt.getMonth() < 4);
  const horizon = addDaysToKey(today, 45);
  const obligations = yearlyObligations(year, {
    boardMeetings: inYear.filter((r) => r.body === 'board').length,
    budgetAssemblyOn: budgetAssembly ? romeDateKey(budgetAssembly.startsAt) : null,
    boardElectedOn: elected,
  })
    .filter((o) => !o.done && o.due <= horizon && o.due >= addDaysToKey(today, -30))
    .map(({ key, title, due, article }) => ({ key, title, due, article }));
  const toConvene = rows
    .filter((r) => r.status === 'proposed' && !r.convenedAt && r.startsAt.getTime() > t)
    .flatMap((r) => {
      const d = convocationDeadline(r.body, r.startsAt, { urgent: r.urgent });
      const state = deadlineState(d, now, null);
      return state === 'soon' || state === 'today' || state === 'late' ? [{ id: r.id, title: r.title, sendBy: d.sendBy, late: state === 'late' }] : [];
    });
  return {
    upcoming: rows
      .filter((r) => r.startsAt.getTime() > t && r.startsAt.getTime() < t + 60 * 86_400_000)
      .slice(0, 5)
      .map((r) => ({ id: r.id, body: r.body, title: r.title, startsAt: r.startsAt.toISOString() })),
    toConvene,
    toMinute: rows
      .filter((r) => r.startsAt.getTime() < t && r.startsAt.getTime() > t - 183 * 86_400_000 && !r.minutesApprovedAt)
      .map((r) => ({ id: r.id, title: r.title, startsAt: r.startsAt.toISOString() })),
    obligations,
  };
}

// ─── Appunti veloci (Mini App Telegram) ───────────────────────────────────────

/**
 * Un appunto ("da discutere alla prossima riunione"), scritto o dettato dal telefono. Va nelle "cose da
 * discutere" della prossima riunione in programma (proposta o convocata); se non ce n'è nessuna resta
 * in attesa in site_settings e entra nella prossima riunione creata. Niente tabella nuova.
 */
const KEY_PENDING_NOTES = 'riunioni.appunti_in_attesa';
const PendingNotes = z.array(z.object({ text: z.string(), by: z.string(), at: z.string() })).max(200);
export type QuickNote = z.infer<typeof PendingNotes>[number];

export const QuickNoteInput = z.object({ text: z.string().trim().min(3, 'Scrivi almeno qualche parola.').max(1000) });

/** "• testo (Nome, 30/12)": una riga nelle cose da discutere. */
export const noteLine = (n: QuickNote) => `• ${n.text.replace(/\s+/g, ' ')} (${n.by}, ${formatDate(n.at, 'short')})`;

async function readPendingNotes(): Promise<QuickNote[]> {
  try {
    const parsed = PendingNotes.safeParse(JSON.parse((await getSetting(KEY_PENDING_NOTES)) ?? '[]'));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

async function takePendingNotes(): Promise<QuickNote[]> {
  const notes = await readPendingNotes();
  if (notes.length) await getDb().delete(siteSettings).where(eq(siteSettings.key, KEY_PENDING_NOTES));
  return notes;
}

/** Prossima riunione in programma che può ancora ricevere argomenti. */
async function nextOpenMeeting(now: Date) {
  const [m] = await getDb()
    .select({ id: meetings.id, title: meetings.title, startsAt: meetings.startsAt, topics: meetings.topics })
    .from(meetings)
    .where(and(gte(meetings.startsAt, now), sql`${meetings.status} in ('proposed', 'convened')`))
    .orderBy(asc(meetings.startsAt))
    .limit(1);
  return m ?? null;
}

export type QuickNotesInfo = { nextMeeting: { id: string; title: string; startsAt: string } | null; waiting: number };

export async function quickNotesInfo(ctx: Ctx, now = new Date()): Promise<QuickNotesInfo> {
  assertManage(ctx);
  const [m, waiting] = await Promise.all([nextOpenMeeting(now), readPendingNotes()]);
  return { nextMeeting: m ? { id: m.id, title: m.title, startsAt: m.startsAt.toISOString() } : null, waiting: waiting.length };
}

export async function addQuickNote(ctx: Ctx, input: z.input<typeof QuickNoteInput>, now = new Date()): Promise<{ meeting: { id: string; title: string } | null }> {
  assertManage(ctx);
  const { text } = QuickNoteInput.parse(input);
  const note: QuickNote = { text, by: ctx.user?.name?.split(' ')[0] || 'Telegram', at: now.toISOString() };
  const db = getDb();
  const m = await nextOpenMeeting(now);
  if (m) {
    const topics = [m.topics, noteLine(note)].filter(Boolean).join('\n').slice(0, 8000);
    await db.update(meetings).set({ topics, updatedAt: now }).where(eq(meetings.id, m.id));
    await audit(db, ctx, 'meetings.note_added', { entityType: 'meeting', entityId: m.id, after: { length: text.length } });
    return { meeting: { id: m.id, title: m.title } };
  }
  const notes = [...(await readPendingNotes()), note].slice(-200);
  await db
    .insert(siteSettings)
    .values({ key: KEY_PENDING_NOTES, value: JSON.stringify(notes) })
    .onConflictDoUpdate({ target: siteSettings.key, set: { value: JSON.stringify(notes), updatedAt: sql`CURRENT_TIMESTAMP` } });
  await audit(db, ctx, 'meetings.note_added', { entityType: 'setting', entityId: KEY_PENDING_NOTES, after: { length: text.length, waiting: notes.length } });
  return { meeting: null };
}
