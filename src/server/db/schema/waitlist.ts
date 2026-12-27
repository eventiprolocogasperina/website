import { sql } from 'drizzle-orm';
import { check, index, integer, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { editions, sessions } from './catalog';

/**
 * Lista d'attesa di un'edizione esaurita (modulo `waitlist`). Chi si iscrive lascia nome, email,
 * telefono e quante persone sono; lo staff li contatta a mano quando si libera un posto. Il sito non
 * manda nessuna email. Una persona compare una volta per data: iscriversi di nuovo aggiorna la riga
 * e tiene la posizione. "Tolto dalla lista" è uno stato, la riga resta come prova del consenso.
 */
export const waitlistStatus = pgEnum('waitlist_status', ['waiting', 'contacted', 'purchased', 'removed']);

export const waitlistEntries = pgTable(
  'mod_waitlist_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    editionId: uuid('edition_id')
      .notNull()
      .references(() => editions.id, { onDelete: 'restrict' }),
    /** Data scelta; null se l'edizione non ha date o se va bene qualsiasi data. */
    sessionId: uuid('session_id').references(() => sessions.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    email: text('email').notNull(),
    phone: text('phone').notNull(),
    people: integer('people').notNull(),
    /** Messaggio facoltativo di chi si iscrive (es. "anche due bambini"). */
    message: text('message'),
    consentText: text('consent_text').notNull(),
    consentAt: timestamp('consent_at', { withTimezone: true }).defaultNow().notNull(),
    status: waitlistStatus('status').default('waiting').notNull(),
    /** Nota interna dello staff (mai mostrata a chi si iscrive). */
    staffNote: text('staff_note'),
    contactedAt: timestamp('contacted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('mod_waitlist_entries_person_uq').on(t.editionId, sql`coalesce(${t.sessionId}, '00000000-0000-0000-0000-000000000000'::uuid)`, sql`lower(${t.email})`),
    index('mod_waitlist_entries_edition_idx').on(t.editionId, t.createdAt),
    check('mod_waitlist_entries_people_ck', sql`${t.people} BETWEEN 1 AND 50`),
  ],
);
