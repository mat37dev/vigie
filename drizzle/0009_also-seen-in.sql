ALTER TABLE "items" ADD COLUMN "also_seen_in" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
-- A duplicate now means a link another source of the pack had already given, counted once per item and source.
-- The stored numbers counted entries seen again at every run, so they cannot be converted: they start again from zero.
UPDATE "source_stats" SET "duplicate_count" = 0;
