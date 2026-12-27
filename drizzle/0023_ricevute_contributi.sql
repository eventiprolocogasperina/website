-- Ricevute dei contributi: numero progressivo per anno, una per ordine pagato. Solo tabelle nuove.
-- Rollback: DROP TABLE "receipts"; DROP TABLE "receipt_counters";
CREATE TABLE "receipt_counters" (
	"year" integer NOT NULL,
	"value" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "receipt_counters_year_pk" PRIMARY KEY("year")
);
--> statement-breakpoint
CREATE TABLE "receipts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"number" integer NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "receipts_number_positive" CHECK ("receipts"."number" > 0)
);
--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_order_id_orders_v2_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders_v2"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "receipts_order_unique" ON "receipts" USING btree ("order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "receipts_year_number_unique" ON "receipts" USING btree ("year","number");--> statement-breakpoint
-- Ricevute per gli ordini già pagati, in ordine di pagamento e con l'anno di Roma: così ogni contributo
-- incassato prima di oggi ha il suo numero, e i contatori ripartono da dove arrivano.
INSERT INTO "receipts" ("order_id", "year", "number", "issued_at")
SELECT o."id",
       EXTRACT(YEAR FROM o."paid_at" AT TIME ZONE 'Europe/Rome')::int,
       ROW_NUMBER() OVER (PARTITION BY EXTRACT(YEAR FROM o."paid_at" AT TIME ZONE 'Europe/Rome') ORDER BY o."paid_at", o."id"),
       o."paid_at"
FROM "orders_v2" o
WHERE o."paid_at" IS NOT NULL
  AND o."deleted_at" IS NULL
  AND o."total_cents" > 0
  AND o."status" IN ('paid', 'partially_refunded', 'refunded')
  AND EXISTS (
    SELECT 1 FROM "payments" p
    WHERE p."order_id" = o."id" AND p."status" = 'succeeded' AND p."method" IN ('nexi', 'cash', 'card_pos', 'bank_transfer')
  );--> statement-breakpoint
INSERT INTO "receipt_counters" ("year", "value")
SELECT "year", MAX("number") FROM "receipts" GROUP BY "year";
