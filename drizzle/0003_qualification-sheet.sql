CREATE TABLE "item_sheets" (
	"item_id" integer PRIMARY KEY NOT NULL,
	"summary" text NOT NULL,
	"summary_lang" text NOT NULL,
	"author_identity" boolean NOT NULL,
	"intention" boolean NOT NULL,
	"freshness" boolean NOT NULL,
	"evidence" boolean NOT NULL,
	"cross_checked" boolean NOT NULL,
	"relevance" boolean NOT NULL,
	"impact" text NOT NULL,
	"impact_note" text NOT NULL,
	"axis" text NOT NULL,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"links" text[] DEFAULT '{}'::text[] NOT NULL,
	"author_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_sheets_summary_lang_check" CHECK ("item_sheets"."summary_lang" in ('fr', 'en')),
	CONSTRAINT "item_sheets_impact_check" CHECK ("item_sheets"."impact" in ('low', 'medium', 'high'))
);
--> statement-breakpoint
ALTER TABLE "item_sheets" ADD CONSTRAINT "item_sheets_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_sheets" ADD CONSTRAINT "item_sheets_author_id_user_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;