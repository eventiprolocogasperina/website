CREATE TYPE "public"."member_status" AS ENUM('awaiting_payment', 'applied', 'admitted', 'rejected', 'withdrawn', 'excluded');--> statement-breakpoint
CREATE TYPE "public"."membership_fee_status" AS ENUM('pending', 'paid', 'refund_due', 'refunded', 'cancelled');--> statement-breakpoint
CREATE TABLE "association_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" integer,
	"status" "member_status" DEFAULT 'awaiting_payment' NOT NULL,
	"member_type" text DEFAULT 'ordinario' NOT NULL,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"birth_place" text NOT NULL,
	"birth_province" text,
	"birth_date" text NOT NULL,
	"tax_code" text NOT NULL,
	"city" text NOT NULL,
	"province" text,
	"postal_code" text,
	"address" text NOT NULL,
	"street_number" text,
	"phone" text NOT NULL,
	"email" text NOT NULL,
	"wants_paper_card" boolean DEFAULT false NOT NULL,
	"paper_card_number" text,
	"access_token" text NOT NULL,
	"statute_accepted_at" timestamp with time zone,
	"privacy_accepted_at" timestamp with time zone,
	"applied_at" timestamp with time zone DEFAULT now() NOT NULL,
	"admitted_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"end_reason" text,
	"withdrawal_requested_at" timestamp with time zone,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "association_members_email_lower" CHECK ("association_members"."email" = lower("association_members"."email")),
	CONSTRAINT "association_members_tax_code_upper" CHECK ("association_members"."tax_code" = upper("association_members"."tax_code")),
	CONSTRAINT "association_members_number_admitted" CHECK ("association_members"."status" NOT IN ('admitted', 'withdrawn', 'excluded') OR "association_members"."number" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "membership_fees" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"member_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"code" text NOT NULL,
	"base_cents" integer NOT NULL,
	"extra_cents" integer DEFAULT 0 NOT NULL,
	"total_cents" integer NOT NULL,
	"status" "membership_fee_status" DEFAULT 'pending' NOT NULL,
	"method" text,
	"provider_ref" text,
	"raw" jsonb,
	"paid_at" timestamp with time zone,
	"receipt_year" integer,
	"receipt_number" integer,
	"refunded_at" timestamp with time zone,
	"refund_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "membership_fees_total" CHECK ("membership_fees"."total_cents" = "membership_fees"."base_cents" + "membership_fees"."extra_cents" AND "membership_fees"."base_cents" >= 0 AND "membership_fees"."extra_cents" >= 0)
);
--> statement-breakpoint
ALTER TABLE "discounts_v2" ADD COLUMN "member_id" uuid;--> statement-breakpoint
ALTER TABLE "discounts_v2" ADD COLUMN "max_units" integer;--> statement-breakpoint
ALTER TABLE "membership_fees" ADD CONSTRAINT "membership_fees_member_id_association_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."association_members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "association_members_number_uq" ON "association_members" USING btree ("number");--> statement-breakpoint
CREATE UNIQUE INDEX "association_members_token_uq" ON "association_members" USING btree ("access_token");--> statement-breakpoint
CREATE UNIQUE INDEX "association_members_tax_code_open_uq" ON "association_members" USING btree ("tax_code") WHERE status IN ('awaiting_payment', 'applied', 'admitted');--> statement-breakpoint
CREATE INDEX "association_members_email_idx" ON "association_members" USING btree ("email");--> statement-breakpoint
CREATE INDEX "association_members_status_idx" ON "association_members" USING btree ("status","applied_at");--> statement-breakpoint
CREATE UNIQUE INDEX "membership_fees_code_uq" ON "membership_fees" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "membership_fees_provider_ref_uq" ON "membership_fees" USING btree ("provider_ref");--> statement-breakpoint
CREATE UNIQUE INDEX "membership_fees_receipt_uq" ON "membership_fees" USING btree ("receipt_year","receipt_number");--> statement-breakpoint
CREATE UNIQUE INDEX "membership_fees_member_year_uq" ON "membership_fees" USING btree ("member_id","year") WHERE status IN ('pending', 'paid', 'refund_due');--> statement-breakpoint
CREATE INDEX "membership_fees_status_idx" ON "membership_fees" USING btree ("status");--> statement-breakpoint
ALTER TABLE "discounts_v2" ADD CONSTRAINT "discounts_v2_member_id_association_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."association_members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "discounts_v2_member_edition_uq" ON "discounts_v2" USING btree ("edition_id","member_id") WHERE member_id IS NOT NULL;--> statement-breakpoint
ALTER TABLE "discounts_v2" ADD CONSTRAINT "discounts_v2_max_units" CHECK ("discounts_v2"."max_units" IS NULL OR "discounts_v2"."max_units" > 0);