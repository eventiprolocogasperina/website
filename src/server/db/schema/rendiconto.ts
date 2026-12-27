import { sql } from 'drizzle-orm';
import { check, date, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from './auth';
import { editions } from './catalog';

/*
 * Rendiconto per cassa (Modello D, DM 5/3/2020) dell'associazione, un anno solare alla volta.
 * Le voci del modello sono chiavi testuali validate nel codice (src/lib/modello-d.ts), così il
 * modello cambia senza migrazioni. Le righe della prima nota non si cancellano: si annullano (§18).
 */

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
};

export const rendicontoYears = pgTable(
  'rendiconto_years',
  {
    year: integer('year').primaryKey(),
    /** `draft` si calcola dai dati; `approved` è bloccato su `snapshot`; `imported` viene da un Excel. */
    status: text('status').default('draft').notNull(),
    /** Importi scritti a mano che sostituiscono quelli calcolati, per voce (centesimi). */
    overrides: jsonb('overrides').$type<Record<string, number>>().default({}).notNull(),
    /** Valori definitivi (approvati o importati): la colonna di confronto dell'anno dopo. */
    snapshot: jsonb('snapshot').$type<Record<string, number>>(),
    /** Colonna dell'anno precedente letta dall'Excel importato, se c'era. */
    comparison: jsonb('comparison').$type<Record<string, number>>(),
    /** Saldi al 1° gennaio; null = quelli al 31/12 dell'anno prima. */
    openingCashCents: integer('opening_cash_cents'),
    openingBankCents: integer('opening_bank_cents'),
    header: text('header'),
    approvedOn: date('approved_on'),
    legalRepresentative: text('legal_representative'),
    treasurer: text('treasurer'),
    /** Relazione illustrativa di ogni raccolta fondi occasionale, per id dell'edizione. */
    fundraisingNotes: jsonb('fundraising_notes').$type<Record<string, string>>().default({}).notNull(),
    updatedBy: uuid('updated_by').references(() => users.id),
    ...timestamps,
  },
  (t) => [check('rendiconto_years_status', sql`${t.status} IN ('draft', 'approved', 'imported')`), check('rendiconto_years_year', sql`${t.year} BETWEEN 2000 AND 2100`)],
);

/**
 * Sezione del Modello D di un'edizione (A, B, C occasionale o abituale), fuori dalla tabella delle
 * edizioni: si sceglie anche per quelle archiviate, che restano intatte (§18.7).
 */
export const rendicontoEditionSections = pgTable(
  'rendiconto_edition_sections',
  {
    editionId: uuid('edition_id')
      .notNull()
      .references(() => editions.id, { onDelete: 'cascade' }),
    section: text('section').notNull(),
    updatedBy: uuid('updated_by').references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.editionId] }), check('rendiconto_edition_sections_section', sql`${t.section} IN ('A', 'B', 'C_OCC', 'C_HAB')`)],
);

/**
 * Prima nota: entrate e uscite che non passano dal sito (quote, contributi, sponsor, banca,
 * commissioni) e i giroconti tra cassa e banca (`line` null, `account` → `to_account`).
 */
export const rendicontoEntries = pgTable(
  'rendiconto_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    entryDate: date('entry_date').notNull(),
    /** Voce del modello; null per un giroconto. */
    line: text('line'),
    description: text('description').notNull(),
    amountCents: integer('amount_cents').notNull(),
    /** `cash` o `bank`: da dove esce o dove entra il denaro. */
    account: text('account').notNull(),
    /** Solo per i giroconti: il conto che riceve. */
    toAccount: text('to_account'),
    /** Edizione a cui si riferisce (per il rendiconto della singola raccolta fondi). */
    editionId: uuid('edition_id').references(() => editions.id),
    notes: text('notes'),
    createdBy: uuid('created_by').references(() => users.id),
    voidedAt: timestamp('voided_at', { withTimezone: true }),
    voidReason: text('void_reason'),
    ...timestamps,
  },
  (t) => [
    index('rendiconto_entries_date_idx').on(t.entryDate),
    check('rendiconto_entries_amount', sql`${t.amountCents} > 0`),
    check('rendiconto_entries_account', sql`${t.account} IN ('cash', 'bank') AND (${t.toAccount} IS NULL OR ${t.toAccount} IN ('cash', 'bank'))`),
    check('rendiconto_entries_kind', sql`(${t.line} IS NULL) = (${t.toAccount} IS NOT NULL)`),
  ],
);
