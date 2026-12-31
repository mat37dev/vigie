ALTER TABLE "filter_samples" ADD COLUMN "reviewed_by" text;--> statement-breakpoint
ALTER TABLE "filter_samples" ADD COLUMN "reviewed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "filter_samples" ADD CONSTRAINT "filter_samples_reviewed_by_user_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;