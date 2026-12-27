-- Lista d'attesa delle edizioni esaurite (modulo waitlist). Solo aggiunte: una tabella nuova e un enum.
-- Rollback: DROP TABLE "mod_waitlist_entries"; DROP TYPE "waitlist_status";
CREATE TYPE "public"."waitlist_status" AS ENUM('waiting', 'contacted', 'purchased', 'removed');--> statement-breakpoint
CREATE TABLE "mod_waitlist_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"edition_id" uuid NOT NULL,
	"session_id" uuid,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"phone" text NOT NULL,
	"people" integer NOT NULL,
	"message" text,
	"consent_text" text NOT NULL,
	"consent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" "waitlist_status" DEFAULT 'waiting' NOT NULL,
	"staff_note" text,
	"contacted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mod_waitlist_entries_people_ck" CHECK ("mod_waitlist_entries"."people" BETWEEN 1 AND 50)
);
--> statement-breakpoint
ALTER TABLE "mod_waitlist_entries" ADD CONSTRAINT "mod_waitlist_entries_edition_id_editions_id_fk" FOREIGN KEY ("edition_id") REFERENCES "public"."editions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mod_waitlist_entries" ADD CONSTRAINT "mod_waitlist_entries_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "mod_waitlist_entries_person_uq" ON "mod_waitlist_entries" USING btree ("edition_id",coalesce("session_id", '00000000-0000-0000-0000-000000000000'::uuid),lower("email"));--> statement-breakpoint
CREATE INDEX "mod_waitlist_entries_edition_idx" ON "mod_waitlist_entries" USING btree ("edition_id","created_at");