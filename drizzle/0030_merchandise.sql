CREATE TABLE "merch_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"price_cents" integer NOT NULL,
	"cost_cents" integer,
	"active" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "merch_items_price" CHECK ("merch_items"."price_cents" >= 0 AND ("merch_items"."cost_cents" IS NULL OR "merch_items"."cost_cents" >= 0))
);
--> statement-breakpoint
CREATE TABLE "merch_movements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"variant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"quantity" integer NOT NULL,
	"reason" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "merch_movements_kind" CHECK ("merch_movements"."kind" IN ('load', 'correction') AND "merch_movements"."quantity" <> 0 AND ("merch_movements"."kind" <> 'load' OR "merch_movements"."quantity" > 0))
);
--> statement-breakpoint
CREATE TABLE "merch_orders" (
	"order_id" uuid PRIMARY KEY NOT NULL,
	"contact_name" text NOT NULL,
	"contact_phone" text,
	"delivered_at" timestamp with time zone,
	"delivered_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "merch_variants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"item_id" uuid NOT NULL,
	"label" text DEFAULT '' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "merch_variant_id" uuid;--> statement-breakpoint
ALTER TABLE "merch_movements" ADD CONSTRAINT "merch_movements_variant_id_merch_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."merch_variants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merch_movements" ADD CONSTRAINT "merch_movements_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merch_orders" ADD CONSTRAINT "merch_orders_order_id_orders_v2_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders_v2"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merch_orders" ADD CONSTRAINT "merch_orders_delivered_by_users_id_fk" FOREIGN KEY ("delivered_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merch_variants" ADD CONSTRAINT "merch_variants_item_id_merch_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."merch_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "merch_movements_variant_idx" ON "merch_movements" USING btree ("variant_id","created_at");--> statement-breakpoint
CREATE INDEX "merch_orders_open_idx" ON "merch_orders" USING btree ("delivered_at");--> statement-breakpoint
CREATE INDEX "merch_variants_item_idx" ON "merch_variants" USING btree ("item_id");--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_merch_variant_id_merch_variants_id_fk" FOREIGN KEY ("merch_variant_id") REFERENCES "public"."merch_variants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "products_merch_variant_idx" ON "products" USING btree ("merch_variant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "products_edition_merch_variant_unique" ON "products" USING btree ("edition_id","merch_variant_id") WHERE "products"."merch_variant_id" IS NOT NULL;