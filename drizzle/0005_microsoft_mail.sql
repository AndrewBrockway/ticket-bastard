ALTER TABLE "users" ADD COLUMN "microsoft_email" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "microsoft_refresh_token_enc" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "microsoft_access_token_enc" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "microsoft_token_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "microsoft_last_scan_at" timestamp with time zone;