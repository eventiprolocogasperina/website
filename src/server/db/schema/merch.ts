import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./auth";
import { ordersV2 } from "./orders";

/*
 * Merchandising dell'associazione (t-shirt, borracce, ...): un catalogo unico con le varianti (taglia,
 * colore) e un solo magazzino, fuori dalle edizioni. Le vendite restano ordini veri (`orders_v2`):
 * - fatte a mano (prenotazioni e vendite fuori evento) stanno nell'edizione nascosta "merchandising"
 *   (src/server/domain/merch), con il contatto e la consegna in `merch_orders`;
 * - fatte agli eventi passano dai prodotti dell'edizione collegati a una variante (`products.merch_variant_id`).
 * I pezzi in magazzino non si salvano: sono i movimenti (carichi e rettifiche) meno i pezzi usciti.
 * Niente si cancella: articoli e varianti si disattivano.
 */

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
};

export const merchItems = pgTable(
  "merch_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    description: text("description"),
    /** Prezzo di listino: lo prendono le vendite a mano e, come proposta, i prodotti portati a un evento. */
    priceCents: integer("price_cents").notNull(),
    /** Costo d'acquisto di un pezzo, facoltativo: serve solo per il margine nella scheda. */
    costCents: integer("cost_cents"),
    active: boolean("active").default(true).notNull(),
    sort: integer("sort").default(0).notNull(),
    ...timestamps,
  },
  (t) => [
    check(
      "merch_items_price",
      sql`${t.priceCents} >= 0 AND (${t.costCents} IS NULL OR ${t.costCents} >= 0)`,
    ),
  ],
);

export const merchVariants = pgTable(
  "merch_variants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    itemId: uuid("item_id")
      .notNull()
      .references(() => merchItems.id),
    /** Taglia, colore o entrambi ("Nera · M"); vuoto per un articolo senza varianti. */
    label: text("label").default("").notNull(),
    active: boolean("active").default(true).notNull(),
    sort: integer("sort").default(0).notNull(),
    ...timestamps,
  },
  (t) => [index("merch_variants_item_idx").on(t.itemId)],
);

/** Carichi (pezzi arrivati, > 0) e rettifiche con segno (conteggio, persi, omaggi): mai cancellati. */
export const merchMovements = pgTable(
  "merch_movements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => merchVariants.id),
    kind: text("kind").notNull(),
    quantity: integer("quantity").notNull(),
    reason: text("reason"),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("merch_movements_variant_idx").on(t.variantId, t.createdAt),
    check(
      "merch_movements_kind",
      sql`${t.kind} IN ('load', 'correction') AND ${t.quantity} <> 0 AND (${t.kind} <> 'load' OR ${t.quantity} > 0)`,
    ),
  ],
);

/** Prenotazione o vendita a mano: chi l'ha chiesta (anche senza email) e quando è stata consegnata. */
export const merchOrders = pgTable(
  "merch_orders",
  {
    orderId: uuid("order_id")
      .primaryKey()
      .references(() => ordersV2.id),
    contactName: text("contact_name").notNull(),
    contactPhone: text("contact_phone"),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    deliveredBy: uuid("delivered_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [index("merch_orders_open_idx").on(t.deliveredAt)],
);
