CREATE TYPE "public"."member_board_kind" AS ENUM('notice', 'meeting', 'minutes', 'report', 'statute', 'document');--> statement-breakpoint
CREATE TABLE "member_board" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "member_board_kind" NOT NULL,
	"title" text NOT NULL,
	"body" text,
	"meeting_at" timestamp with time zone,
	"location" text,
	"file_name" text,
	"file_type" text,
	"file_size" integer,
	"file_data" "bytea",
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_board_file_size" CHECK ("member_board"."file_size" IS NULL OR "member_board"."file_size" <= 5242880)
);
--> statement-breakpoint
CREATE TABLE "member_login_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"code_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "member_meeting_replies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"post_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"reply" text NOT NULL,
	"delegate_to" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_meeting_replies_reply" CHECK ("member_meeting_replies"."reply" IN ('present', 'delegate', 'absent'))
);
--> statement-breakpoint
CREATE TABLE "member_volunteers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"member_id" uuid NOT NULL,
	"edition_id" uuid NOT NULL,
	"session_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"tasks" text[] DEFAULT '{}'::text[] NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "association_members" ADD COLUMN "notify_email" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "association_members" ADD COLUMN "notify_whatsapp" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "member_meeting_replies" ADD CONSTRAINT "member_meeting_replies_post_id_member_board_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."member_board"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_meeting_replies" ADD CONSTRAINT "member_meeting_replies_member_id_association_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."association_members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_volunteers" ADD CONSTRAINT "member_volunteers_member_id_association_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."association_members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_volunteers" ADD CONSTRAINT "member_volunteers_edition_id_editions_id_fk" FOREIGN KEY ("edition_id") REFERENCES "public"."editions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "member_board_published_idx" ON "member_board" USING btree ("published_at");--> statement-breakpoint
CREATE INDEX "member_login_codes_email_idx" ON "member_login_codes" USING btree ("email","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "member_meeting_replies_uq" ON "member_meeting_replies" USING btree ("post_id","member_id");--> statement-breakpoint
CREATE UNIQUE INDEX "member_volunteers_uq" ON "member_volunteers" USING btree ("member_id","edition_id");--> statement-breakpoint
CREATE INDEX "member_volunteers_edition_idx" ON "member_volunteers" USING btree ("edition_id");