CREATE TABLE "screen_heartbeats" (
	"id" uuid PRIMARY KEY NOT NULL,
	"edition_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"label" text NOT NULL,
	"state" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	"reload_requested_at" timestamp with time zone,
	"silent_alert_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "screen_heartbeats_kind" CHECK ("screen_heartbeats"."kind" IN ('cassa', 'reparto', 'pronti'))
);
--> statement-breakpoint
ALTER TABLE "order_lines" ADD COLUMN "ready_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "screen_heartbeats" ADD CONSTRAINT "screen_heartbeats_edition_id_editions_id_fk" FOREIGN KEY ("edition_id") REFERENCES "public"."editions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "screen_heartbeats_edition_idx" ON "screen_heartbeats" USING btree ("edition_id","last_seen_at");--> statement-breakpoint
UPDATE "order_lines" SET "ready_at" = "updated_at" WHERE "prep_status" IN ('ready', 'delivered');
