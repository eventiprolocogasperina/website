import { sql } from 'drizzle-orm';
import { check, integer, pgTable, primaryKey, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { ordersV2 } from './orders';

/*
 * Ricevute dei contributi: una per ogni ordine pagato con importo, online o in cassa. Il numero è
 * progressivo per anno solare (fuso Europe/Rome) e non si riusa mai: una ricevuta non si cancella,
 * nemmeno se l'ordine viene rimborsato (il PDF lo dice). Il PDF non si salva: si crea dai dati
 * dell'ordine quando serve, così non pesa sul database.
 */
export const receipts = pgTable(
  'receipts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => ordersV2.id),
    year: integer('year').notNull(),
    number: integer('number').notNull(),
    issuedAt: timestamp('issued_at', { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('receipts_order_unique').on(t.orderId),
    uniqueIndex('receipts_year_number_unique').on(t.year, t.number),
    check('receipts_number_positive', sql`${t.number} > 0`),
  ],
);

/** Ultimo numero di ricevuta usato in ogni anno: incremento atomico come `cash_counters`. */
export const receiptCounters = pgTable(
  'receipt_counters',
  {
    year: integer('year').notNull(),
    value: integer('value').default(0).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.year] })],
);
