-- Destinatario della ricevuta (persona o ente), inserito prima di creare il PDF. Solo colonne nuove, vuote.
-- Va applicata DOPO la 0024 (Modello D): con drizzle una migrazione con data più vecchia di quella già applicata viene saltata.
-- Rollback: ALTER TABLE "receipts" DROP CONSTRAINT "receipts_recipient_kind", DROP COLUMN "recipient_kind", DROP COLUMN "recipient_first_name",
-- DROP COLUMN "recipient_last_name", DROP COLUMN "recipient_company", DROP COLUMN "recipient_tax_code", DROP COLUMN "recipient_email",
-- DROP COLUMN "recipient_address", DROP COLUMN "recipient_set_at";
ALTER TABLE "receipts" ADD COLUMN "recipient_kind" text;--> statement-breakpoint
ALTER TABLE "receipts" ADD COLUMN "recipient_first_name" text;--> statement-breakpoint
ALTER TABLE "receipts" ADD COLUMN "recipient_last_name" text;--> statement-breakpoint
ALTER TABLE "receipts" ADD COLUMN "recipient_company" text;--> statement-breakpoint
ALTER TABLE "receipts" ADD COLUMN "recipient_tax_code" text;--> statement-breakpoint
ALTER TABLE "receipts" ADD COLUMN "recipient_email" text;--> statement-breakpoint
ALTER TABLE "receipts" ADD COLUMN "recipient_address" text;--> statement-breakpoint
ALTER TABLE "receipts" ADD COLUMN "recipient_set_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_recipient_kind" CHECK ("receipts"."recipient_kind" IS NULL OR "receipts"."recipient_kind" IN ('person', 'entity'));