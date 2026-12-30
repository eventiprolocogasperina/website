CREATE TYPE "public"."meeting_body" AS ENUM('assembly', 'board');--> statement-breakpoint
CREATE TYPE "public"."meeting_status" AS ENUM('proposed', 'convened', 'held', 'cancelled');--> statement-breakpoint
CREATE TABLE "meetings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"body" "meeting_body" NOT NULL,
	"status" "meeting_status" DEFAULT 'proposed' NOT NULL,
	"title" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"second_call_at" timestamp with time zone,
	"location" text,
	"urgent" boolean DEFAULT false NOT NULL,
	"topics" text,
	"agenda" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"convened_at" timestamp with time zone,
	"convocation_post_id" uuid,
	"attendees" text,
	"notes" text,
	"minutes" text,
	"minutes_approved_at" timestamp with time zone,
	"minutes_post_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "meetings_second_call" CHECK ("meetings"."second_call_at" IS NULL OR "meetings"."second_call_at" > "meetings"."starts_at")
);
--> statement-breakpoint
CREATE TABLE "user_ai_keys" (
	"user_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"key_encrypted" text NOT NULL,
	"key_hint" text NOT NULL,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_ai_keys_user_id_provider_pk" PRIMARY KEY("user_id","provider"),
	CONSTRAINT "user_ai_keys_provider" CHECK ("user_ai_keys"."provider" IN ('claude', 'gemini'))
);
--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_convocation_post_id_member_board_id_fk" FOREIGN KEY ("convocation_post_id") REFERENCES "public"."member_board"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_minutes_post_id_member_board_id_fk" FOREIGN KEY ("minutes_post_id") REFERENCES "public"."member_board"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_ai_keys" ADD CONSTRAINT "user_ai_keys_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "meetings_starts_idx" ON "meetings" USING btree ("starts_at");