import 'server-only';
import { and, asc, count, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { can } from '@/server/auth/permissions';
import type { Ctx } from '@/server/auth/context-shared';
import { getDb, withTransaction } from '@/server/db/client';
import { editions, sessions, waitlistEntries } from '@/server/db/schema';
import { audit } from '@/server/domain/audit';
import { getCheckout } from '@/server/domain/checkout';
import { DomainError } from '@/server/domain/errors';
import { WAITLIST_CONSENT_TEXT, WAITLIST_STATUS_LABELS, type WaitlistStatus } from './rules';

/*
 * Lista d'attesa (modulo waitlist). Iscrizione dalla pagina d'acquisto, elenco e stati nell'admin.
 * Nessuna email: lo staff contatta a mano. Le risposte pubbliche non dicono mai se un'email era
 * già in lista, e nel registro attività finiscono solo stati e note, mai i contatti (§18.11).
 */

export const JoinWaitlistInput = z.object({
  edition: z.string().trim().min(1).max(120),
  /** null = va bene qualsiasi data tra quelle esaurite. */
  sessionId: z.string().uuid().nullish(),
  name: z.string().trim().min(2, 'Scrivi nome e cognome.').max(120),
  email: z.string().trim().toLowerCase().max(200).email('Scrivi un indirizzo email valido.'),
  phone: z
    .string()
    .trim()
    .max(30)
    .regex(/^\+?[\d\s./-]{6,}$/, 'Scrivi un numero di telefono valido.'),
  people: z.coerce.number().int('Indica quante persone siete.').min(1, 'Indica quante persone siete.').max(50),
  message: z.string().trim().max(300).nullish(),
  consent: z.literal(true, { error: 'Per iscriverti serve il consenso.' }),
  /** Campo nascosto anti-bot: chi lo riempie non viene iscritto. */
  website: z.string().max(0).optional(),
});
export type JoinWaitlistInput = z.input<typeof JoinWaitlistInput>;

/** Iscrive alla lista d'attesa. Iscriversi di nuovo con la stessa email aggiorna i dati e tiene la posizione. */
export async function joinWaitlist(input: JoinWaitlistInput): Promise<void> {
  const data = JoinWaitlistInput.parse(input);
  const view = await getCheckout(data.edition);
  const list = view?.waitlist;
  if (!view || !list) throw new DomainError('VALIDATION', { message: 'La lista d’attesa per questo evento non è aperta.' });
  let sessionId = data.sessionId ?? null;
  if (list.sessions.length === 1) sessionId = list.sessions[0].id;
  if (sessionId && !list.sessions.some((s) => s.id === sessionId)) throw new DomainError('VALIDATION', { message: 'Quella data non è esaurita: puoi acquistare i biglietti.' });
  if (data.people > list.maxPeople) throw new DomainError('VALIDATION', { message: `Al massimo ${list.maxPeople} persone per iscrizione.` });
  await getDb().execute(sql`
    INSERT INTO ${waitlistEntries} (edition_id, session_id, name, email, phone, people, message, consent_text)
    VALUES (${view.edition.id}, ${sessionId}, ${data.name}, ${data.email}, ${data.phone}, ${data.people}, ${data.message || null}, ${WAITLIST_CONSENT_TEXT})
    ON CONFLICT (edition_id, coalesce(session_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(email)) DO UPDATE
      SET name = EXCLUDED.name, phone = EXCLUDED.phone, people = EXCLUDED.people, message = EXCLUDED.message,
          consent_text = EXCLUDED.consent_text, consent_at = now(), updated_at = now(),
          status = CASE WHEN ${waitlistEntries.status} IN ('removed', 'purchased') THEN 'waiting'::waitlist_status ELSE ${waitlistEntries.status} END`);
}

export type WaitlistRow = {
  id: string;
  position: number | null;
  sessionId: string | null;
  /** Data scelta, "Qualsiasi data", o null se l'edizione non ha date. */
  sessionLabel: string | null;
  name: string;
  email: string;
  phone: string;
  people: number;
  message: string | null;
  status: WaitlistStatus;
  staffNote: string | null;
  createdAt: string;
  contactedAt: string | null;
};

async function editionFor(ctx: Ctx, slug: string, permission: 'orders.read' | 'orders.edit') {
  const [edition] = await getDb().select().from(editions).where(eq(editions.slug, slug));
  if (!edition) throw new DomainError('NOT_FOUND');
  if (!can(ctx, permission, { edition: edition.slug })) throw new DomainError('FORBIDDEN');
  return edition;
}

/**
 * Elenco dell'edizione in ordine d'iscrizione. `position` = posto in coda tra chi è ancora
 * "In attesa" o "Contattato", contato per data (chi ha scelto "qualsiasi data" ha una coda sua).
 */
export async function listWaitlist(ctx: Ctx, slug: string): Promise<WaitlistRow[]> {
  const edition = await editionFor(ctx, slug, 'orders.read');
  const rows = await getDb()
    .select({ e: waitlistEntries, sessionLabel: sessions.label })
    .from(waitlistEntries)
    .leftJoin(sessions, eq(sessions.id, waitlistEntries.sessionId))
    .where(eq(waitlistEntries.editionId, edition.id))
    .orderBy(asc(waitlistEntries.createdAt));
  const [{ n: dayCount }] = await getDb().select({ n: count() }).from(sessions).where(eq(sessions.editionId, edition.id));
  const queue = new Map<string, number>();
  return rows.map(({ e, sessionLabel }) => {
    let position: number | null = null;
    if (e.status === 'waiting' || e.status === 'contacted') {
      const key = e.sessionId ?? '';
      position = (queue.get(key) ?? 0) + 1;
      queue.set(key, position);
    }
    return {
      id: e.id,
      position,
      sessionId: e.sessionId,
      sessionLabel: sessionLabel ?? (dayCount ? 'Qualsiasi data' : null),
      name: e.name,
      email: e.email,
      phone: e.phone,
      people: e.people,
      message: e.message,
      status: e.status,
      staffNote: e.staffNote,
      createdAt: e.createdAt.toISOString(),
      contactedAt: e.contactedAt?.toISOString() ?? null,
    };
  });
}

export const UpdateWaitlistInput = z.object({
  id: z.string().uuid(),
  status: z.enum(Object.keys(WAITLIST_STATUS_LABELS) as [WaitlistStatus, ...WaitlistStatus[]]),
  staffNote: z.string().trim().max(500).nullish(),
});

/** Cambia stato e nota interna di un'iscrizione. "Contattato" ricorda la prima volta. */
export async function updateWaitlistEntry(ctx: Ctx, slug: string, input: z.input<typeof UpdateWaitlistInput>): Promise<void> {
  const data = UpdateWaitlistInput.parse(input);
  const edition = await editionFor(ctx, slug, 'orders.edit');
  if (edition.status === 'archived') throw new DomainError('EDITION_ARCHIVED');
  await withTransaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(waitlistEntries)
      .where(and(eq(waitlistEntries.id, data.id), eq(waitlistEntries.editionId, edition.id)))
      .for('update');
    if (!before) throw new DomainError('NOT_FOUND');
    const staffNote = data.staffNote === undefined ? before.staffNote : data.staffNote || null;
    const contactedAt = before.contactedAt ?? (data.status === 'contacted' ? new Date() : null);
    await tx.update(waitlistEntries).set({ status: data.status, staffNote, contactedAt, updatedAt: new Date() }).where(eq(waitlistEntries.id, before.id));
    await audit(tx, ctx, 'waitlist.updated', {
      entityType: 'waitlist_entry',
      entityId: before.id,
      edition: edition.slug,
      before: { status: before.status, staffNote: before.staffNote },
      after: { status: data.status, staffNote },
    });
  });
}

/** Righe del CSV (separatore ";", per Excel). */
export function waitlistCsvRows(rows: WaitlistRow[]) {
  const header = ['Posizione', 'Data', 'Nome', 'Email', 'Telefono', 'Persone', 'Messaggio', 'Stato', 'Nota interna', 'Iscritto il', 'Contattato il'];
  const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString('it-IT', { timeZone: 'Europe/Rome' }) : '');
  return {
    header,
    rows: rows.map((r) => [r.position, r.sessionLabel ?? '', r.name, r.email, r.phone, r.people, r.message, WAITLIST_STATUS_LABELS[r.status], r.staffNote, fmt(r.createdAt), fmt(r.contactedAt)]),
  };
}
