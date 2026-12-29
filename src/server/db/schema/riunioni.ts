import { sql } from 'drizzle-orm';
import { boolean, check, index, jsonb, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from './auth';
import { memberBoard } from './soci';

/*
 * Riunioni dell'assemblea dei soci e del Consiglio direttivo (29-12-2026): proposta, convocazione,
 * ordine del giorno e verbale. Le scadenze di convocazione si calcolano nel codice dallo statuto
 * (src/lib/riunioni/statuto.ts). La convocazione e il verbale si pubblicano nella bacheca soci;
 * nessuna email parte da sola.
 */
export const meetingBody = pgEnum('meeting_body', ['assembly', 'board']);
export const meetingStatus = pgEnum('meeting_status', ['proposed', 'convened', 'held', 'cancelled']);

export type AgendaItem = { title: string; note?: string | null; article?: string | null; source?: 'manual' | 'rule' | 'claude' };

export const meetings = pgTable(
  'meetings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    body: meetingBody('body').notNull(),
    status: meetingStatus('status').default('proposed').notNull(),
    title: text('title').notNull(),
    /** Prima convocazione (o unica, per il Consiglio). */
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    /** Seconda convocazione dell'assemblea (art. 7.4). */
    secondCallAt: timestamp('second_call_at', { withTimezone: true }),
    location: text('location'),
    /** Consiglio convocato d'urgenza (24 ore, art. 8.9). */
    urgent: boolean('urgent').default(false).notNull(),
    /** Cose da discutere, appunti liberi prima della riunione. */
    topics: text('topics'),
    agenda: jsonb('agenda').$type<AgendaItem[]>().default(sql`'[]'::jsonb`).notNull(),
    /** Quando l'avviso è stato davvero inviato (lo segna chi lo invia). */
    convenedAt: timestamp('convened_at', { withTimezone: true }),
    convocationPostId: uuid('convocation_post_id').references(() => memberBoard.id, { onDelete: 'set null' }),
    /** Presenti, assenti, deleghe: testo libero scritto da chi verbalizza. */
    attendees: text('attendees'),
    /** Appunti presi durante la riunione, da cui nasce la bozza del verbale. */
    notes: text('notes'),
    minutes: text('minutes'),
    minutesApprovedAt: timestamp('minutes_approved_at', { withTimezone: true }),
    minutesPostId: uuid('minutes_post_id').references(() => memberBoard.id, { onDelete: 'set null' }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('meetings_starts_idx').on(t.startsAt), check('meetings_second_call', sql`${t.secondCallAt} IS NULL OR ${t.secondCallAt} > ${t.startsAt}`)],
);

/**
 * Chiave API di Claude personale di un utente dell'admin: cifrata (AES-256-GCM) e mai rimandata al
 * browser; si vede solo l'ultimo pezzo. La usa solo il suo proprietario.
 */
export const userAiKeys = pgTable('user_ai_keys', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  keyEncrypted: text('key_encrypted').notNull(),
  keyHint: text('key_hint').notNull(),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});
