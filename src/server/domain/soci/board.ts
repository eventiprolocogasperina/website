import 'server-only';
import { and, asc, count, desc, eq, inArray, isNotNull } from 'drizzle-orm';
import { z } from 'zod';
import type { Ctx } from '@/server/auth/context-shared';
import { can } from '@/server/auth/permissions';
import { getDb } from '@/server/db/client';
import { associationMembers, editions, memberBoard, memberMeetingReplies, memberVolunteers, membershipFees, sessions } from '@/server/db/schema';
import { voteRight } from './area';
import { audit } from '@/server/domain/audit';
import { sendLoggedEmail } from '@/server/domain/email-templates/log';
import { DomainError } from '@/server/domain/errors';
import { actionEmail, siteUrl } from '@/server/email/send';

/* Bacheca dei soci e volontari, lato admin (`members.manage`). */

const assertManage = (ctx: Ctx) => {
  if (!can(ctx, 'members.manage')) throw new DomainError('FORBIDDEN');
};

export const BOARD_KINDS = { notice: 'Avviso', meeting: 'Convocazione d’assemblea', minutes: 'Verbale', report: 'Rendiconto o bilancio', statute: 'Statuto e regolamenti', document: 'Documento' } as const;
export type BoardKind = keyof typeof BOARD_KINDS;

export type BoardRow = {
  id: string;
  kind: BoardKind;
  title: string;
  body: string | null;
  meetingAt: string | null;
  location: string | null;
  fileName: string | null;
  fileSize: number | null;
  publishedAt: string | null;
  /** `votes`: presenti e deleghe con diritto di voto (art. 7.1). */
  replies: { present: number; delegate: number; absent: number; votes: number; list: Array<{ name: string; reply: string; delegateTo: string | null; canVote: boolean }> };
};

export async function listBoard(ctx: Ctx): Promise<BoardRow[]> {
  assertManage(ctx);
  const db = getDb();
  const posts = await db
    .select({ id: memberBoard.id, kind: memberBoard.kind, title: memberBoard.title, body: memberBoard.body, meetingAt: memberBoard.meetingAt, location: memberBoard.location, fileName: memberBoard.fileName, fileSize: memberBoard.fileSize, publishedAt: memberBoard.publishedAt })
    .from(memberBoard)
    .orderBy(desc(memberBoard.createdAt));
  const meetings = posts.filter((p) => p.kind === 'meeting').map((p) => p.id);
  const replies = meetings.length
    ? await db
        .select({ postId: memberMeetingReplies.postId, memberId: memberMeetingReplies.memberId, reply: memberMeetingReplies.reply, delegateTo: memberMeetingReplies.delegateTo, first: associationMembers.firstName, last: associationMembers.lastName, status: associationMembers.status, admittedAt: associationMembers.admittedAt })
        .from(memberMeetingReplies)
        .innerJoin(associationMembers, eq(associationMembers.id, memberMeetingReplies.memberId))
        .where(inArray(memberMeetingReplies.postId, meetings))
        .orderBy(asc(associationMembers.lastName))
    : [];
  const ids = [...new Set(replies.map((r) => r.memberId))];
  const paid = ids.length ? await db.select({ memberId: membershipFees.memberId, year: membershipFees.year }).from(membershipFees).where(and(inArray(membershipFees.memberId, ids), eq(membershipFees.status, 'paid'))) : [];
  return posts.map((p) => {
    const own = replies.map((r) => ({ ...r, canVote: r.postId === p.id && voteRight(r, paid.filter((x) => x.memberId === r.memberId).map((x) => x.year), p.meetingAt).canVote })).filter((r) => r.postId === p.id);
    const n = (k: string) => own.filter((r) => r.reply === k).length;
    return {
      ...p,
      meetingAt: p.meetingAt?.toISOString() ?? null,
      publishedAt: p.publishedAt?.toISOString() ?? null,
      replies: {
        present: n('present'),
        delegate: n('delegate'),
        absent: n('absent'),
        votes: own.filter((r) => r.canVote && r.reply !== 'absent').length,
        list: own.map((r) => ({ name: `${r.last} ${r.first}`, reply: r.reply, delegateTo: r.delegateTo, canVote: r.canVote })),
      },
    };
  });
}

export const MAX_FILE_BYTES = 4 * 1024 * 1024;

export const BoardInput = z.object({
  id: z.uuid().nullish(),
  kind: z.enum(Object.keys(BOARD_KINDS) as [BoardKind, ...BoardKind[]]),
  title: z.string().trim().min(3, 'Scrivi un titolo.').max(160),
  body: z.string().trim().max(8000).nullish(),
  meetingAt: z.string().datetime({ offset: true }).nullish(),
  location: z.string().trim().max(200).nullish(),
  publish: z.boolean(),
});

/** Crea o modifica un elemento della bacheca; il file (PDF) arriva a parte da una rotta, fino a 4 MB. */
export async function saveBoardPost(ctx: Ctx, input: z.input<typeof BoardInput>, file: { name: string; type: string; data: Buffer } | null, removeFile = false): Promise<{ id: string }> {
  assertManage(ctx);
  const data = BoardInput.parse(input);
  if (file) {
    if (file.data.length > MAX_FILE_BYTES) throw new DomainError('VALIDATION', { message: 'Il file supera 4 MB.' });
    if (!['application/pdf', 'image/jpeg', 'image/png'].includes(file.type)) throw new DomainError('VALIDATION', { message: 'Carica un PDF, JPG o PNG.' });
  }
  const values = {
    kind: data.kind,
    title: data.title,
    body: data.body || null,
    meetingAt: data.kind === 'meeting' && data.meetingAt ? new Date(data.meetingAt) : null,
    location: data.kind === 'meeting' ? data.location || null : null,
    updatedAt: new Date(),
    ...(file ? { fileName: file.name.slice(0, 120), fileType: file.type, fileSize: file.data.length, fileData: file.data } : removeFile ? { fileName: null, fileType: null, fileSize: null, fileData: null } : {}),
  };
  const db = getDb();
  if (data.id) {
    const [before] = await db.select({ publishedAt: memberBoard.publishedAt }).from(memberBoard).where(eq(memberBoard.id, data.id));
    if (!before) throw new DomainError('NOT_FOUND');
    await db
      .update(memberBoard)
      .set({ ...values, publishedAt: data.publish ? (before.publishedAt ?? new Date()) : null })
      .where(eq(memberBoard.id, data.id));
    await audit(db, ctx, 'member_board.updated', { entityType: 'member_board', entityId: data.id, after: { kind: data.kind, title: data.title, published: data.publish } });
    return { id: data.id };
  }
  const [row] = await db.insert(memberBoard).values({ ...values, publishedAt: data.publish ? new Date() : null }).returning({ id: memberBoard.id });
  await audit(db, ctx, 'member_board.created', { entityType: 'member_board', entityId: row.id, after: { kind: data.kind, title: data.title, published: data.publish } });
  return row;
}

export async function deleteBoardPost(ctx: Ctx, id: string): Promise<void> {
  assertManage(ctx);
  const db = getDb();
  const [p] = await db.delete(memberBoard).where(eq(memberBoard.id, z.uuid().parse(id))).returning({ title: memberBoard.title });
  if (!p) throw new DomainError('NOT_FOUND');
  await audit(db, ctx, 'member_board.deleted', { entityType: 'member_board', entityId: id, before: { title: p.title } });
}

export async function boardFileForStaff(ctx: Ctx, id: string) {
  assertManage(ctx);
  const [p] = await getDb().select({ data: memberBoard.fileData, name: memberBoard.fileName, type: memberBoard.fileType }).from(memberBoard).where(eq(memberBoard.id, z.uuid().parse(id)));
  return p?.data ? p : null;
}

/** Avviso per email ai soci in regola che lo vogliono ricevere. Solo dal pulsante. */
export async function notifyMembersOfPost(ctx: Ctx, id: string): Promise<{ sent: number }> {
  assertManage(ctx);
  const db = getDb();
  const [p] = await db.select().from(memberBoard).where(and(eq(memberBoard.id, z.uuid().parse(id)), isNotNull(memberBoard.publishedAt)));
  if (!p) throw new DomainError('CONFLICT', { message: 'Prima pubblica l’elemento.' });
  const members = await db
    .select({ email: associationMembers.email, first: associationMembers.firstName, token: associationMembers.accessToken })
    .from(associationMembers)
    .where(and(eq(associationMembers.status, 'admitted'), eq(associationMembers.notifyEmail, true)));
  const when = p.meetingAt ? new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', dateStyle: 'full', timeStyle: 'short' }).format(p.meetingAt) : null;
  let sent = 0;
  for (const m of members) {
    const ok = await sendLoggedEmail(
      actionEmail({
        sender: 'iscrizioni',
        to: m.email,
        subject: `${BOARD_KINDS[p.kind]}: ${p.title}`,
        intro: `Ciao ${m.first}, nella bacheca dei soci c’è una novità: ${p.title}.${when ? ` L’assemblea è ${when}${p.location ? `, ${p.location}` : ''}.` : ''}${p.kind === 'meeting' ? ' Dall’area soci puoi dirci se ci sarai o dare la delega.' : ''}`,
        button: 'Apri l’area soci',
        url: `${siteUrl()}/soci/${m.token}#bacheca`,
        outro: 'Ricevi questa email perché sei socio. Puoi smettere di riceverle dalle preferenze nell’area soci.',
      }),
      { templateKey: 'member_board.notice' },
    );
    if (ok) sent++;
  }
  await audit(db, ctx, 'member_board.notified', { entityType: 'member_board', entityId: id, after: { sent } });
  return { sent };
}

export type VolunteerRow = { edition: string; editionId: string; startsAt: string | null; people: Array<{ name: string; phone: string; email: string; days: string[]; tasks: string[]; note: string | null }> };

export async function listVolunteers(ctx: Ctx): Promise<VolunteerRow[]> {
  assertManage(ctx);
  const db = getDb();
  const rows = await db
    .select({ v: memberVolunteers, edition: editions.title, startsAt: editions.startsAt, first: associationMembers.firstName, last: associationMembers.lastName, phone: associationMembers.phone, email: associationMembers.email })
    .from(memberVolunteers)
    .innerJoin(editions, eq(editions.id, memberVolunteers.editionId))
    .innerJoin(associationMembers, eq(associationMembers.id, memberVolunteers.memberId))
    .orderBy(desc(editions.startsAt), asc(associationMembers.lastName));
  const sessionIds = [...new Set(rows.flatMap((r) => r.v.sessionIds))];
  const labels = sessionIds.length ? await db.select({ id: sessions.id, label: sessions.label }).from(sessions).where(inArray(sessions.id, sessionIds)) : [];
  const out = new Map<string, VolunteerRow>();
  for (const r of rows) {
    const e = out.get(r.v.editionId) ?? { edition: r.edition, editionId: r.v.editionId, startsAt: r.startsAt?.toISOString() ?? null, people: [] };
    e.people.push({ name: `${r.last} ${r.first}`, phone: r.phone, email: r.email, days: r.v.sessionIds.map((id) => labels.find((l) => l.id === id)?.label ?? '').filter(Boolean), tasks: r.v.tasks, note: r.v.note });
    out.set(r.v.editionId, e);
  }
  return [...out.values()];
}

export async function boardCounts() {
  const [r] = await getDb().select({ n: count() }).from(memberBoard).where(isNotNull(memberBoard.publishedAt));
  return r?.n ?? 0;
}
