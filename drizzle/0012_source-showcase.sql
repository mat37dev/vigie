ALTER TABLE "sources" ADD COLUMN "showcase" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- The official sources feed the official feed unless their file says otherwise; the next sync writes the flag.
UPDATE "sources" SET "showcase" = true WHERE "category" = 'official' AND "type" <> 'manual';
