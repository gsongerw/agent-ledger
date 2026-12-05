CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "roi_model_versions" ADD COLUMN "approval_note" text;--> statement-breakpoint
ALTER TABLE "roi_model_versions" ADD COLUMN "editor_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "roi_model_versions" ADD COLUMN "submitted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "roi_model_versions" ADD COLUMN "submitted_by" uuid;--> statement-breakpoint
ALTER TABLE "roi_model_versions" ADD COLUMN "submitted_to" uuid;--> statement-breakpoint
ALTER TABLE "roi_model_versions" ADD COLUMN "submit_note" text;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "roi_model_versions" ADD CONSTRAINT "roi_model_versions_submitted_by_users_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roi_model_versions" ADD CONSTRAINT "roi_model_versions_submitted_to_users_id_fk" FOREIGN KEY ("submitted_to") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "roi_model_versions_one_approved" ON "roi_model_versions" USING btree ("model_id") WHERE status = 'approved';