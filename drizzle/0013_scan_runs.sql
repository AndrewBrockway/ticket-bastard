CREATE TABLE "scan_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"trigger" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"users_ok" integer DEFAULT 0 NOT NULL,
	"users_failed" integer DEFAULT 0 NOT NULL,
	"users_reauth" integer DEFAULT 0 NOT NULL,
	"users_more" integer DEFAULT 0 NOT NULL,
	"outcomes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"error_kinds" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"claude_calls" integer DEFAULT 0 NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"claude_ms" integer DEFAULT 0 NOT NULL,
	"purged" integer DEFAULT 0 NOT NULL,
	"purge_failed" integer DEFAULT 0 NOT NULL,
	"inbound_cleared" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "scan_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "processed_messages" ADD COLUMN "error_kind" text;--> statement-breakpoint
CREATE INDEX "scan_runs_started_idx" ON "scan_runs" USING btree ("started_at");