CREATE TABLE "digest_items" (
	"digest_id" integer NOT NULL,
	"item_id" integer NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "digest_items_digest_id_item_id_pk" PRIMARY KEY("digest_id","item_id")
);
--> statement-breakpoint
CREATE TABLE "digests" (
	"id" serial PRIMARY KEY NOT NULL,
	"pack_id" text NOT NULL,
	"week" date NOT NULL,
	"title" text NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"lang" text NOT NULL,
	"state" text DEFAULT 'draft' NOT NULL,
	"author_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone,
	"corrected_at" timestamp with time zone,
	CONSTRAINT "digests_pack_id_week_lang_unique" UNIQUE("pack_id","week","lang"),
	CONSTRAINT "digests_lang_check" CHECK ("digests"."lang" in ('fr', 'en')),
	CONSTRAINT "digests_state_check" CHECK ("digests"."state" in ('draft', 'published')),
	CONSTRAINT "digests_body_length_check" CHECK (char_length("digests"."body") <= 20000),
	CONSTRAINT "digests_week_monday_check" CHECK (extract(isodow from "digests"."week") = 1),
	CONSTRAINT "digests_published_at_check" CHECK (("digests"."state" = 'published') = ("digests"."published_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "digest_items" ADD CONSTRAINT "digest_items_digest_id_digests_id_fk" FOREIGN KEY ("digest_id") REFERENCES "public"."digests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "digest_items" ADD CONSTRAINT "digest_items_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "digests" ADD CONSTRAINT "digests_pack_id_packs_id_fk" FOREIGN KEY ("pack_id") REFERENCES "public"."packs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "digests" ADD CONSTRAINT "digests_author_id_user_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "digest_items_item_id_idx" ON "digest_items" USING btree ("item_id");