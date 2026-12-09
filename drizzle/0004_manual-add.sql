ALTER TABLE "items" ADD COLUMN "source_label" text;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "added_by" text;--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_added_by_user_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;