import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, jsonb, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

/*
 * Soci dell'associazione (area soci, 29-12-2026). Una riga per persona: è anche il libro soci
 * (art. 15 CTS). La domanda arriva dal sito già con la quota pagata (scelta di Niccolo); il
 * Consiglio direttivo la ammette o la respinge (art. 23 CTS) e, se la respinge, la quota va
 * restituita. Nulla si cancella: recesso, esclusione e rifiuto sono stati con data e motivo.
 * Dati personali: visibili solo con `members.manage`, mai nei log o su Telegram (§18.11).
 */
export const memberStatus = pgEnum('member_status', ['awaiting_payment', 'applied', 'admitted', 'rejected', 'withdrawn', 'excluded']);
export const membershipFeeStatus = pgEnum('membership_fee_status', ['pending', 'paid', 'refund_due', 'refunded', 'cancelled']);

export const associationMembers = pgTable(
  'association_members',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Numero nel libro soci, assegnato all'ammissione e mai riusato. */
    number: integer('number'),
    status: memberStatus('status').default('awaiting_payment').notNull(),
    memberType: text('member_type').default('ordinario').notNull(),
    firstName: text('first_name').notNull(),
    lastName: text('last_name').notNull(),
    birthPlace: text('birth_place').notNull(),
    birthProvince: text('birth_province'),
    birthDate: text('birth_date').notNull(),
    /** Maiuscolo. */
    taxCode: text('tax_code').notNull(),
    city: text('city').notNull(),
    province: text('province'),
    postalCode: text('postal_code'),
    address: text('address').notNull(),
    streetNumber: text('street_number'),
    phone: text('phone').notNull(),
    /** Minuscola: serve per l'accesso all'area soci e per i codici sconto personali. */
    email: text('email').notNull(),
    /** Tessera UNPLI cartacea, solo su richiesta. */
    wantsPaperCard: boolean('wants_paper_card').default(false).notNull(),
    paperCardNumber: text('paper_card_number'),
    /** Link personale dell'area soci (/soci/<token>): chi lo ha vede i dati del socio. */
    accessToken: text('access_token').notNull(),
    statuteAcceptedAt: timestamp('statute_accepted_at', { withTimezone: true }),
    privacyAcceptedAt: timestamp('privacy_accepted_at', { withTimezone: true }),
    appliedAt: timestamp('applied_at', { withTimezone: true }).defaultNow().notNull(),
    admittedAt: timestamp('admitted_at', { withTimezone: true }),
    /** Rifiuto, recesso o esclusione: data e motivo (il motivo del rifiuto va comunicato, art. 23 CTS). */
    endedAt: timestamp('ended_at', { withTimezone: true }),
    endReason: text('end_reason'),
    /** Richiesta di recesso fatta dall'area soci, da confermare in admin. */
    withdrawalRequestedAt: timestamp('withdrawal_requested_at', { withTimezone: true }),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('association_members_number_uq').on(t.number),
    uniqueIndex('association_members_token_uq').on(t.accessToken),
    // Una persona ha una sola posizione aperta: dopo un rifiuto o un recesso può ripresentare domanda.
    uniqueIndex('association_members_tax_code_open_uq').on(t.taxCode).where(sql`status IN ('awaiting_payment', 'applied', 'admitted')`),
    index('association_members_email_idx').on(t.email),
    index('association_members_status_idx').on(t.status, t.appliedAt),
    check('association_members_email_lower', sql`${t.email} = lower(${t.email})`),
    check('association_members_tax_code_upper', sql`${t.taxCode} = upper(${t.taxCode})`),
    check('association_members_number_admitted', sql`${t.status} NOT IN ('admitted', 'withdrawn', 'excluded') OR ${t.number} IS NOT NULL`),
  ],
);

/**
 * Quote associative, una per socio e per anno. Si pagano con Nexi dal sito (codice `SOCyy-XXXX`,
 * lo stesso formato dei codici ordine) oppure si segnano in admin (contanti o bonifico). La ricevuta
 * usa la stessa numerazione annuale delle ricevute dei contributi (`receipt_counters`).
 */
export const membershipFees = pgTable(
  'membership_fees',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    memberId: uuid('member_id')
      .notNull()
      .references(() => associationMembers.id, { onDelete: 'restrict' }),
    year: integer('year').notNull(),
    code: text('code').notNull(),
    baseCents: integer('base_cents').notNull(),
    /** Contributo volontario del socio sostenitore. */
    extraCents: integer('extra_cents').default(0).notNull(),
    totalCents: integer('total_cents').notNull(),
    status: membershipFeeStatus('status').default('pending').notNull(),
    /** nexi | cash | bank_transfer */
    method: text('method'),
    providerRef: text('provider_ref'),
    /** Campi dell'esito Nexi, senza dati della carta. */
    raw: jsonb('raw').$type<Record<string, unknown>>(),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    receiptYear: integer('receipt_year'),
    receiptNumber: integer('receipt_number'),
    refundedAt: timestamp('refunded_at', { withTimezone: true }),
    refundNote: text('refund_note'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('membership_fees_code_uq').on(t.code),
    uniqueIndex('membership_fees_provider_ref_uq').on(t.providerRef),
    uniqueIndex('membership_fees_receipt_uq').on(t.receiptYear, t.receiptNumber),
    // Una sola quota valida per socio e anno (le annullate e rimborsate restano come storico).
    uniqueIndex('membership_fees_member_year_uq').on(t.memberId, t.year).where(sql`status IN ('pending', 'paid', 'refund_due')`),
    index('membership_fees_status_idx').on(t.status),
    check('membership_fees_total', sql`${t.totalCents} = ${t.baseCents} + ${t.extraCents} AND ${t.baseCents} >= 0 AND ${t.extraCents} >= 0`),
  ],
);
