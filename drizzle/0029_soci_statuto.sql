ALTER TABLE "association_members" ADD COLUMN "can_reapply" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "association_members" ADD COLUMN "guardian_name" text;--> statement-breakpoint
ALTER TABLE "association_members" ADD COLUMN "guardian_email" text;--> statement-breakpoint
ALTER TABLE "association_members" ADD COLUMN "guardian_token" text;--> statement-breakpoint
ALTER TABLE "association_members" ADD COLUMN "guardian_confirmed_at" timestamp with time zone;