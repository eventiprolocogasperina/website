import 'server-only';
import { createHash, createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { formatReceiptNumber, isPersonalTaxCode, romeYear } from '@/lib/receipts/receipt';
import { presaleEndsAt } from '@/lib/soci/presale';
import { currentYear } from '@/lib/soci/rules';
import { moduleSettings } from '@/modules/registry';
import type { MemberPresaleSettings } from '@/modules/member-presale/module';
import { getDb } from '@/server/db/client';
import {
  associationMembers,
  checkinLists,
  checkins,
  customers,
  editions,
  memberBoard,
  memberLoginCodes,
  memberMeetingReplies,
  memberVolunteers,
  membershipFees,
  ordersV2,
  receipts,
  sessions,
  ticketsV2,
} from '@/server/db/schema';
import { audit } from '@/server/domain/audit';
import { sendLoggedEmail } from '@/server/domain/email-templates/log';
import { DomainError } from '@/server/domain/errors';
import { getReceiptView, issueReceiptForCustomer, receiptFileName, renderReceiptPdf } from '@/server/domain/receipts';
import { actionEmail } from '@/server/email/send';
import type { WalletCard } from '@/server/integrations/wallet/card';
import { cardCode, getMemberArea } from '@/server/domain/soci';

/*
 * Area soci, seconda parte (29-12-2026): accesso con codice via email e sessione di 30 giorni,
 * famiglia (più soci con la stessa email), tutte le ricevute, storico, bacheca e assemblee,
 * volontariato, preferenze. Chi ha il link o la sessione vede solo i soci della propria email.
 */

const OPEN = ['awaiting_payment', 'applied', 'admitted'] as const;
const db = () => getDb();

async function memberByToken(token: string) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) throw new DomainError('NOT_FOUND');
  const [m] = await db().select().from(associationMembers).where(eq(associationMembers.accessToken, token));
  if (!m) throw new DomainError('NOT_FOUND');
  return m;
}

// ─── Accesso con codice e sessione ────────────────────────────────────────────

const SESSION_DAYS = 30;
const secret = () => {
  const s = process.env.AUTH_SECRET;
  if (!s) throw new Error('AUTH_SECRET mancante');
  return s;
};
const hashCode = (email: string, code: string) => createHash('sha256').update(`${secret()}:${email}:${code}`).digest('hex');

/** Manda un codice di 6 cifre (10 minuti). Risposta sempre uguale: non dice se l'email è di un socio. */
export async function requestLoginCode(emailInput: string, now = new Date()): Promise<void> {
  const email = z.string().trim().toLowerCase().email('Scrivi un indirizzo email valido.').max(200).parse(emailInput);
  const [m] = await db()
    .select({ id: associationMembers.id })
    .from(associationMembers)
    .where(and(eq(associationMembers.email, email), inArray(associationMembers.status, [...OPEN])))
    .limit(1);
  if (!m) return;
  const recent = await db()
    .select({ id: memberLoginCodes.id })
    .from(memberLoginCodes)
    .where(and(eq(memberLoginCodes.email, email), gt(memberLoginCodes.createdAt, new Date(now.getTime() - 15 * 60_000))));
  if (recent.length >= 3) return;
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  await db().insert(memberLoginCodes).values({ email, codeHash: hashCode(email, code), expiresAt: new Date(now.getTime() + 10 * 60_000) });
  await sendLoggedEmail(
    actionEmail({
      sender: 'iscrizioni',
      to: email,
      subject: `${code} è il tuo codice per l’area soci`,
      intro: 'Ecco il codice per entrare nell’area soci. Scrivilo nella pagina da cui l’hai chiesto: vale 10 minuti.',
      highlight: { label: 'Il tuo codice', value: code },
      outro: 'Se non l’hai chiesto tu, ignora questa email.',
    }),
    { templateKey: 'membership.login_code' },
  );
}

/** Controlla il codice: restituisce il valore del cookie di sessione, o null. */
export async function verifyLoginCode(emailInput: string, codeInput: string, now = new Date()): Promise<string | null> {
  const email = z.string().trim().toLowerCase().email().max(200).parse(emailInput);
  const code = z.string().trim().regex(/^\d{6}$/, 'Il codice ha 6 cifre.').parse(codeInput);
  const [row] = await db()
    .select()
    .from(memberLoginCodes)
    .where(and(eq(memberLoginCodes.email, email), isNull(memberLoginCodes.usedAt), gt(memberLoginCodes.expiresAt, now)))
    .orderBy(desc(memberLoginCodes.createdAt))
    .limit(1);
  if (!row || row.attempts >= 5) return null;
  const a = Buffer.from(row.codeHash);
  const b = Buffer.from(hashCode(email, code));
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    await db().update(memberLoginCodes).set({ attempts: row.attempts + 1 }).where(eq(memberLoginCodes.id, row.id));
    return null;
  }
  await db().update(memberLoginCodes).set({ usedAt: now }).where(eq(memberLoginCodes.id, row.id));
  return signSession(email, now);
}

export function signSession(email: string, now = new Date()): string {
  const payload = `${Buffer.from(email).toString('base64url')}.${now.getTime() + SESSION_DAYS * 86_400_000}`;
  return `${payload}.${createHmac('sha256', secret()).update(`socio:${payload}`).digest('base64url')}`;
}

/** Email della sessione, se il cookie è valido e non scaduto. */
export function readSession(value: string | undefined, now = new Date()): string | null {
  if (!value) return null;
  const parts = value.split('.');
  if (parts.length !== 3) return null;
  const [e, exp, sig] = parts;
  const want = Buffer.from(createHmac('sha256', secret()).update(`socio:${e}.${exp}`).digest('base64url'));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got) || Number(exp) < now.getTime()) return null;
  return Buffer.from(e, 'base64url').toString('utf8');
}

export const SESSION_COOKIE = 'pl_socio';
export const SESSION_MAX_AGE = SESSION_DAYS * 86_400;

/** Soci (aperti) di un'email: la famiglia. */
export async function familyByEmail(email: string) {
  return db()
    .select({ token: associationMembers.accessToken, firstName: associationMembers.firstName, lastName: associationMembers.lastName, status: associationMembers.status, number: associationMembers.number })
    .from(associationMembers)
    .where(and(eq(associationMembers.email, email), inArray(associationMembers.status, [...OPEN])))
    .orderBy(asc(associationMembers.firstName));
}

// ─── Ricevute, storico, riepilogo ─────────────────────────────────────────────

export type MemberExtras = {
  family: Array<{ token: string; name: string; current: boolean }>;
  receipts: Array<{ year: number; items: Array<{ kind: 'fee' | 'order'; id: string; label: string; date: string; totalCents: number; number: string | null; href: string }> ; totalCents: number }>;
  history: { years: number[]; since: string | null; events: Array<{ title: string; date: string }> };
  board: Array<{ id: string; kind: string; title: string; body: string | null; meetingAt: string | null; location: string | null; hasFile: boolean; fileName: string | null; publishedAt: string; reply: { reply: string; delegateTo: string | null } | null; vote: { canVote: boolean; reason: string | null } | null }>;
  volunteer: Array<{ editionId: string; title: string; startsAt: string | null; sessions: Array<{ id: string; label: string }>; mine: { sessionIds: string[]; tasks: string[]; note: string | null } | null }>;
  prefs: { notifyEmail: boolean; notifyWhatsapp: boolean };
};

export const VOLUNTEER_TASKS = ['Ingresso e biglietti', 'Cassa', 'Cucina e stand', 'Allestimento e smontaggio', 'Animazione e bambini', 'Foto e social', 'Dove serve'] as const;

export async function getMemberExtras(token: string, now = new Date()): Promise<MemberExtras> {
  const m = await memberByToken(token);
  const admitted = m.status === 'admitted';
  const [family, fees, orders, attended, board, upcoming, mine] = await Promise.all([
    familyByEmail(m.email),
    db().select().from(membershipFees).where(and(eq(membershipFees.memberId, m.id), inArray(membershipFees.status, ['paid', 'refund_due', 'refunded']))),
    db()
      .select({ id: ordersV2.id, code: ordersV2.code, accessToken: ordersV2.accessToken, paidAt: ordersV2.paidAt, totalCents: ordersV2.totalCents, title: editions.title, rYear: receipts.year, rNum: receipts.number })
      .from(ordersV2)
      .innerJoin(customers, eq(customers.id, ordersV2.customerId))
      .innerJoin(editions, eq(editions.id, ordersV2.editionId))
      .leftJoin(receipts, eq(receipts.orderId, ordersV2.id))
      .where(and(eq(customers.email, m.email), isNotNull(ordersV2.paidAt), sql`${ordersV2.totalCents} > 0`, isNull(ordersV2.deletedAt)))
      .orderBy(desc(ordersV2.paidAt))
      .limit(100),
    db()
      .selectDistinct({ title: editions.title, startsAt: editions.startsAt, at: sql<Date>`min(${checkins.at})` })
      .from(checkins)
      .innerJoin(ticketsV2, eq(ticketsV2.id, checkins.ticketId))
      .innerJoin(ordersV2, eq(ordersV2.id, ticketsV2.orderId))
      .innerJoin(customers, eq(customers.id, ordersV2.customerId))
      .innerJoin(checkinLists, eq(checkinLists.id, checkins.checkinListId))
      .innerJoin(editions, eq(editions.id, checkinLists.editionId))
      .where(eq(customers.email, m.email))
      .groupBy(editions.title, editions.startsAt)
      .orderBy(desc(sql`min(${checkins.at})`))
      .limit(30),
    admitted
      ? db().select().from(memberBoard).where(isNotNull(memberBoard.publishedAt)).orderBy(desc(memberBoard.publishedAt)).limit(30)
      : Promise.resolve([] as Array<typeof memberBoard.$inferSelect>),
    admitted
      ? db()
          .select({ id: editions.id, title: editions.title, startsAt: editions.startsAt })
          .from(editions)
          .where(and(inArray(editions.status, ['draft', 'published', 'on_sale', 'sold_out']), gte(editions.startsAt, now)))
          .orderBy(asc(editions.startsAt))
          .limit(10)
      : Promise.resolve([]),
    db().select().from(memberVolunteers).where(eq(memberVolunteers.memberId, m.id)),
  ]);
  const replies = board.length ? await db().select().from(memberMeetingReplies).where(and(eq(memberMeetingReplies.memberId, m.id), inArray(memberMeetingReplies.postId, board.map((b) => b.id)))) : [];
  const sessionRows = upcoming.length ? await db().select({ id: sessions.id, label: sessions.label, editionId: sessions.editionId }).from(sessions).where(inArray(sessions.editionId, upcoming.map((e) => e.id))).orderBy(asc(sessions.startsAt)) : [];

  const items = [
    ...fees
      .filter((f) => f.paidAt)
      .map((f) => ({
        kind: 'fee' as const,
        id: f.id,
        label: `Quota associativa ${f.year}${f.status === 'refunded' ? ' (restituita)' : ''}`,
        date: f.paidAt!.toISOString(),
        totalCents: f.totalCents,
        number: f.receiptYear && f.receiptNumber ? formatReceiptNumber(f.receiptYear, f.receiptNumber) : null,
        href: `/soci/${token}/ricevuta/${f.id}`,
      })),
    ...orders.map((o) => ({
      kind: 'order' as const,
      id: o.id,
      label: `${o.title} · ordine ${o.code}`,
      date: o.paidAt!.toISOString(),
      totalCents: o.totalCents,
      number: o.rYear && o.rNum ? formatReceiptNumber(o.rYear, o.rNum) : null,
      href: `/soci/${token}/ricevuta-ordine/${o.id}`,
    })),
  ].sort((a, b) => b.date.localeCompare(a.date));
  const byYear = new Map<number, typeof items>();
  for (const it of items) {
    const y = romeYear(new Date(it.date));
    byYear.set(y, [...(byYear.get(y) ?? []), it]);
  }
  const paidYears = [...new Set(fees.filter((f) => f.status === 'paid').map((f) => f.year))].sort((a, b) => b - a);
  const paidYearsAll = paidYears;

  return {
    family: family.map((f) => ({ token: f.token, name: `${f.firstName} ${f.lastName}`, current: f.token === token })),
    receipts: [...byYear].map(([year, list]) => ({ year, items: list, totalCents: list.reduce((s, i) => s + i.totalCents, 0) })),
    history: { years: paidYears, since: m.admittedAt?.toISOString() ?? null, events: attended.map((a) => ({ title: a.title, date: new Date(a.at).toISOString() })) },
    board: board.map((b) => {
      const r = replies.find((x) => x.postId === b.id);
      return {
        id: b.id,
        kind: b.kind,
        title: b.title,
        body: b.body,
        meetingAt: b.meetingAt?.toISOString() ?? null,
        location: b.location,
        hasFile: !!b.fileName,
        fileName: b.fileName,
        publishedAt: b.publishedAt!.toISOString(),
        reply: r ? { reply: r.reply, delegateTo: r.delegateTo } : null,
        vote: b.kind === 'meeting' ? voteRight(m, paidYearsAll, b.meetingAt, now) : null,
      };
    }),
    volunteer: upcoming.map((e) => {
      const v = mine.find((x) => x.editionId === e.id);
      return {
        editionId: e.id,
        title: e.title,
        startsAt: e.startsAt?.toISOString() ?? null,
        sessions: sessionRows.filter((s) => s.editionId === e.id).map((s) => ({ id: s.id, label: s.label })),
        mine: v ? { sessionIds: v.sessionIds, tasks: v.tasks, note: v.note } : null,
      };
    }),
    prefs: { notifyEmail: m.notifyEmail, notifyWhatsapp: m.notifyWhatsapp },
  };
}

/** Ricevuta di un acquisto dall'area soci: l'ordine dev'essere della sua email. Il destinatario, se manca, è il socio. */
export async function orderReceiptForMember(token: string, orderId: string): Promise<{ pdf: Buffer; fileName: string } | { redirect: string } | null> {
  if (!z.uuid().safeParse(orderId).success) return null;
  const m = await memberByToken(token).catch(() => null);
  if (!m) return null;
  const [o] = await db()
    .select({ id: ordersV2.id, accessToken: ordersV2.accessToken })
    .from(ordersV2)
    .innerJoin(customers, eq(customers.id, ordersV2.customerId))
    .where(and(eq(ordersV2.id, orderId), eq(customers.email, m.email)));
  if (!o) return null;
  let view = await getReceiptView(o.id);
  if (!view) return null;
  if (!view.recipient) {
    // Codice fiscale non controllabile (es. inserito su carta): i dati si mettono dalla pagina dei biglietti.
    if (!isPersonalTaxCode(m.taxCode)) return { redirect: `/i-miei-biglietti/${o.accessToken}` };
    const address = [`${m.address}${m.streetNumber ? ` ${m.streetNumber}` : ''}`, [m.postalCode, m.city, m.province ? `(${m.province})` : null].filter(Boolean).join(' ')].join(', ');
    await issueReceiptForCustomer(o.id, { kind: 'person', firstName: m.firstName, lastName: m.lastName, company: '', taxCode: m.taxCode, email: m.email, address }, false);
    view = await getReceiptView(o.id);
    if (!view) return null;
  }
  return { pdf: await renderReceiptPdf(view), fileName: receiptFileName(view) };
}

// ─── Bacheca, assemblee, volontariato, preferenze ─────────────────────────────

/**
 * Diritto di voto in assemblea (art. 7.1 dello statuto): socio ammesso, iscritto nel libro da almeno
 * 3 mesi alla data dell'assemblea e in regola con la quota dell'anno in cui si svolge.
 */
export function voteRight(m: { status: string; admittedAt: Date | null }, paidYears: number[], meetingAt: Date | null, now = new Date()): { canVote: boolean; reason: string | null } {
  const at = meetingAt ?? now;
  if (m.status !== 'admitted' || !m.admittedAt) return { canVote: false, reason: 'Non sei ancora socio.' };
  const three = new Date(m.admittedAt);
  three.setMonth(three.getMonth() + 3);
  if (three.getTime() > at.getTime()) return { canVote: false, reason: `Potrai votare dopo 3 mesi di iscrizione (dal ${new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', dateStyle: 'short' }).format(three)}).` };
  const year = romeYear(at);
  if (!paidYears.includes(year)) return { canVote: false, reason: `Per votare serve la quota ${year} pagata.` };
  return { canVote: true, reason: null };
}

const normName = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z ]/g, ' ').split(/\s+/).filter(Boolean).sort().join(' ');

export async function boardFileForMember(token: string, postId: string) {
  if (!z.uuid().safeParse(postId).success) return null;
  const m = await memberByToken(token).catch(() => null);
  if (!m || m.status !== 'admitted') return null;
  const [p] = await db()
    .select({ data: memberBoard.fileData, name: memberBoard.fileName, type: memberBoard.fileType })
    .from(memberBoard)
    .where(and(eq(memberBoard.id, postId), isNotNull(memberBoard.publishedAt)));
  return p?.data ? p : null;
}

export const ReplyInput = z
  .object({ postId: z.uuid(), reply: z.enum(['present', 'delegate', 'absent']), delegateTo: z.string().trim().max(120).nullish() })
  .refine((v) => v.reply !== 'delegate' || (v.delegateTo ?? '').length >= 3, { message: 'Scrivi a chi dai la delega.', path: ['delegateTo'] });

export async function replyToMeeting(token: string, input: z.input<typeof ReplyInput>, now = new Date()): Promise<void> {
  const data = ReplyInput.parse(input);
  const m = await memberByToken(token);
  if (m.status !== 'admitted') throw new DomainError('FORBIDDEN');
  const [p] = await db().select({ kind: memberBoard.kind, meetingAt: memberBoard.meetingAt }).from(memberBoard).where(and(eq(memberBoard.id, data.postId), isNotNull(memberBoard.publishedAt)));
  if (!p || p.kind !== 'meeting') throw new DomainError('NOT_FOUND');
  if (p.meetingAt && p.meetingAt.getTime() < now.getTime()) throw new DomainError('CONFLICT', { message: 'L’assemblea si è già svolta.' });
  if (data.reply === 'delegate') {
    const paid = await db().select({ year: membershipFees.year }).from(membershipFees).where(and(eq(membershipFees.memberId, m.id), eq(membershipFees.status, 'paid')));
    const right = voteRight(m, paid.map((x) => x.year), p.meetingAt, now);
    if (!right.canVote) throw new DomainError('CONFLICT', { message: `Non puoi delegare il voto: ${right.reason}` });
    const wanted = normName(data.delegateTo ?? '');
    if (wanted === normName(`${m.firstName} ${m.lastName}`)) throw new DomainError('VALIDATION', { message: 'Non puoi delegare te stesso.' });
    const admitted = await db().select({ id: associationMembers.id, first: associationMembers.firstName, last: associationMembers.lastName }).from(associationMembers).where(eq(associationMembers.status, 'admitted'));
    const match = admitted.find((a) => normName(`${a.first} ${a.last}`) === wanted);
    if (match) data.delegateTo = `${match.first} ${match.last}`;
    if (!match) throw new DomainError('VALIDATION', { message: 'Il delegato dev’essere un socio: scrivi nome e cognome come risultano nel libro soci.' });
    // Art. 7.3: ogni socio presente può avere una sola delega.
    const others = await db().select({ memberId: memberMeetingReplies.memberId, to: memberMeetingReplies.delegateTo }).from(memberMeetingReplies).where(and(eq(memberMeetingReplies.postId, data.postId), eq(memberMeetingReplies.reply, 'delegate')));
    if (others.some((o) => o.memberId !== m.id && normName(o.to ?? '') === wanted)) throw new DomainError('CONFLICT', { message: 'Questa persona ha già una delega per questa assemblea: per lo statuto se ne può avere una sola.' });
  }
  await db()
    .insert(memberMeetingReplies)
    .values({ postId: data.postId, memberId: m.id, reply: data.reply, delegateTo: data.reply === 'delegate' ? data.delegateTo : null })
    .onConflictDoUpdate({ target: [memberMeetingReplies.postId, memberMeetingReplies.memberId], set: { reply: data.reply, delegateTo: data.reply === 'delegate' ? data.delegateTo : null, updatedAt: now } });
}

export const VolunteerInput = z.object({
  editionId: z.uuid(),
  available: z.boolean(),
  sessionIds: z.array(z.uuid()).max(30).default([]),
  tasks: z.array(z.enum(VOLUNTEER_TASKS)).max(10).default([]),
  note: z.string().trim().max(500).nullish(),
});

export async function saveVolunteer(token: string, input: z.input<typeof VolunteerInput>): Promise<void> {
  const data = VolunteerInput.parse(input);
  const m = await memberByToken(token);
  if (m.status !== 'admitted') throw new DomainError('FORBIDDEN');
  if (!data.available) {
    await db().delete(memberVolunteers).where(and(eq(memberVolunteers.memberId, m.id), eq(memberVolunteers.editionId, data.editionId)));
    return;
  }
  const own = data.sessionIds.length ? await db().select({ id: sessions.id }).from(sessions).where(and(eq(sessions.editionId, data.editionId), inArray(sessions.id, data.sessionIds))) : [];
  if (own.length !== new Set(data.sessionIds).size) throw new DomainError('VALIDATION', { message: 'Date non valide.' });
  const values = { sessionIds: data.sessionIds, tasks: data.tasks, note: data.note || null, updatedAt: new Date() };
  await db()
    .insert(memberVolunteers)
    .values({ memberId: m.id, editionId: data.editionId, ...values })
    .onConflictDoUpdate({ target: [memberVolunteers.memberId, memberVolunteers.editionId], set: values });
}

export async function updatePrefs(token: string, input: { notifyEmail: boolean; notifyWhatsapp: boolean }): Promise<void> {
  const data = z.object({ notifyEmail: z.boolean(), notifyWhatsapp: z.boolean() }).parse(input);
  const m = await memberByToken(token);
  await db().update(associationMembers).set({ ...data, updatedAt: new Date() }).where(eq(associationMembers.id, m.id));
  await audit(db(), null, 'membership.prefs_updated', { entityType: 'member', entityId: m.id, after: data });
}

/** Socio in regola nell'anno: ammesso e quota pagata (prevendita soci). */
export async function isMemberInGoodStanding(email: string, year = currentYear(new Date())): Promise<boolean> {
  const [r] = await db()
    .select({ id: associationMembers.id })
    .from(associationMembers)
    .innerJoin(membershipFees, and(eq(membershipFees.memberId, associationMembers.id), eq(membershipFees.status, 'paid'), eq(membershipFees.year, year)))
    .where(and(eq(associationMembers.email, email.trim().toLowerCase()), eq(associationMembers.status, 'admitted')))
    .limit(1);
  return !!r;
}

// ─── Tessera nei wallet ───────────────────────────────────────────────────────


/** Tessera per Apple/Google Wallet: solo per soci ammessi con numero. */
export async function walletCardFor(token: string, origin: string): Promise<WalletCard | null> {
  const area = await getMemberArea(token);
  if (!area || area.status !== 'admitted' || area.number === null || !area.cardCode) return null;
  const [m] = await db().select({ id: associationMembers.id }).from(associationMembers).where(eq(associationMembers.accessToken, token));
  return {
    serial: `socio-${m.id}`,
    name: `${area.firstName} ${area.lastName}`,
    typeLabel: area.memberType === 'sostenitore' ? 'Socio sostenitore' : 'Socio ordinario',
    numberLabel: String(area.number).padStart(4, '0'),
    validLabel: area.validYear ? `31/12/${area.validYear}` : 'Da rinnovare',
    validUntil: area.validYear ? new Date(`${area.validYear}-12-31T22:59:59Z`) : null,
    since: area.admittedAt ? String(romeYear(new Date(area.admittedAt))) : null,
    verifyUrl: `${origin}/soci/tessera/${cardCode(m.id)}`,
    areaUrl: `${origin}/soci/${token}`,
  };
}

/** Fine della prevendita soci di un'edizione, se è in corso. */
export async function memberPresaleUntil(editionId: string, now = new Date()): Promise<Date | null> {
  const [e] = await db().select({ modules: editions.enabledModules, settings: editions.moduleSettings }).from(editions).where(eq(editions.id, editionId));
  if (!e || !e.modules.includes('member-presale')) return null;
  const { publicFrom } = moduleSettings('member-presale', e.settings) as MemberPresaleSettings;
  const end = presaleEndsAt(publicFrom);
  return end && now < end ? end : null;
}

/**
 * Modulo di delega precompilato per un'assemblea pubblicata: dati del socio delegante dal libro soci,
 * nome del delegato dalla sua risposta. Dei dati del delegato non si mette altro (sono di un altro socio).
 */
export async function delegaForMember(token: string, postId: string): Promise<{ pdf: Buffer; fileName: string } | null> {
  if (!z.uuid().safeParse(postId).success) return null;
  const m = await memberByToken(token).catch(() => null);
  if (!m || m.status !== 'admitted') return null;
  const [p] = await db()
    .select({ title: memberBoard.title, meetingAt: memberBoard.meetingAt, location: memberBoard.location })
    .from(memberBoard)
    .where(and(eq(memberBoard.id, postId), eq(memberBoard.kind, 'meeting'), isNotNull(memberBoard.publishedAt)));
  if (!p) return null;
  const [r] = await db().select({ delegateTo: memberMeetingReplies.delegateTo, reply: memberMeetingReplies.reply }).from(memberMeetingReplies).where(and(eq(memberMeetingReplies.postId, postId), eq(memberMeetingReplies.memberId, m.id)));
  const fmt = (o: Intl.DateTimeFormatOptions) => (p.meetingAt ? new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', ...o }).format(p.meetingAt) : '');
  const [y, mo, d] = m.birthDate.split('-');
  const { renderToBuffer } = await import('@react-pdf/renderer');
  const { DelegaPdf } = await import('@/lib/soci/DelegaPdf');
  const { pdfImage } = await import('@/server/email/pdf-image');
  const logo = await pdfImage('/img/Logo_color_sm.png').catch(() => undefined);
  const pdf = await renderToBuffer(
    DelegaPdf({
      d: {
        logo,
        delegante: {
          name: `${m.firstName} ${m.lastName}`,
          birthPlace: m.birthPlace + (m.birthProvince ? ` (${m.birthProvince})` : ''),
          birthDate: y && mo && d ? `${d}/${mo}/${y}` : m.birthDate,
          city: m.city,
          province: m.province ?? '',
          postalCode: m.postalCode ?? '',
          address: m.address,
          streetNumber: m.streetNumber ?? '',
        },
        delegato: r?.reply === 'delegate' ? (r.delegateTo ?? '') : '',
        meetingDate: fmt({ day: '2-digit', month: '2-digit', year: 'numeric' }),
        meetingTime: fmt({ hour: '2-digit', minute: '2-digit' }),
        location: p.location ?? '',
        title: p.title,
      },
    }),
  );
  return { pdf, fileName: `delega-assemblea-${p.meetingAt ? p.meetingAt.toISOString().slice(0, 10) : 'soci'}.pdf` };
}
