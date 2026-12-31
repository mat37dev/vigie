ALTER TABLE "items" ADD COLUMN "matched_terms" text[];--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "discard_reason" text;--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_discard_reason_check" CHECK ("items"."discard_reason" in ('off-topic', 'redundant', 'shallow', 'outdated'));