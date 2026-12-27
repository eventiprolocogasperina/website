-- Rendiconto per cassa (Modello D): anni, sezione del rendiconto per edizione, prima nota, voce
-- scelta a mano su un costo. Solo aggiunte. Costruita sopra la 0022 (lista d'attesa) e la 0023 (ricevute).
-- Rollback: DROP TABLE "rendiconto_entries", "rendiconto_edition_sections", "rendiconto_years";
-- ALTER TABLE "costs" DROP COLUMN "rendiconto_line".
CREATE TABLE "rendiconto_edition_sections" (
	"edition_id" uuid NOT NULL,
	"section" text NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rendiconto_edition_sections_edition_id_pk" PRIMARY KEY("edition_id"),
	CONSTRAINT "rendiconto_edition_sections_section" CHECK ("rendiconto_edition_sections"."section" IN ('A', 'B', 'C_OCC', 'C_HAB'))
);
--> statement-breakpoint
CREATE TABLE "rendiconto_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entry_date" date NOT NULL,
	"line" text,
	"description" text NOT NULL,
	"amount_cents" integer NOT NULL,
	"account" text NOT NULL,
	"to_account" text,
	"edition_id" uuid,
	"notes" text,
	"created_by" uuid,
	"voided_at" timestamp with time zone,
	"void_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rendiconto_entries_amount" CHECK ("rendiconto_entries"."amount_cents" > 0),
	CONSTRAINT "rendiconto_entries_account" CHECK ("rendiconto_entries"."account" IN ('cash', 'bank') AND ("rendiconto_entries"."to_account" IS NULL OR "rendiconto_entries"."to_account" IN ('cash', 'bank'))),
	CONSTRAINT "rendiconto_entries_kind" CHECK (("rendiconto_entries"."line" IS NULL) = ("rendiconto_entries"."to_account" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "rendiconto_years" (
	"year" integer PRIMARY KEY NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"overrides" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"snapshot" jsonb,
	"comparison" jsonb,
	"opening_cash_cents" integer,
	"opening_bank_cents" integer,
	"header" text,
	"approved_on" date,
	"legal_representative" text,
	"treasurer" text,
	"fundraising_notes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rendiconto_years_status" CHECK ("rendiconto_years"."status" IN ('draft', 'approved', 'imported')),
	CONSTRAINT "rendiconto_years_year" CHECK ("rendiconto_years"."year" BETWEEN 2000 AND 2100)
);
--> statement-breakpoint
ALTER TABLE "costs" ADD COLUMN "rendiconto_line" text;--> statement-breakpoint
ALTER TABLE "rendiconto_edition_sections" ADD CONSTRAINT "rendiconto_edition_sections_edition_id_editions_id_fk" FOREIGN KEY ("edition_id") REFERENCES "public"."editions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rendiconto_edition_sections" ADD CONSTRAINT "rendiconto_edition_sections_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rendiconto_entries" ADD CONSTRAINT "rendiconto_entries_edition_id_editions_id_fk" FOREIGN KEY ("edition_id") REFERENCES "public"."editions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rendiconto_entries" ADD CONSTRAINT "rendiconto_entries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rendiconto_years" ADD CONSTRAINT "rendiconto_years_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "rendiconto_entries_date_idx" ON "rendiconto_entries" USING btree ("entry_date");