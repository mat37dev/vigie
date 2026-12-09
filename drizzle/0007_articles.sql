CREATE TABLE "article_items" (
	"article_id" integer NOT NULL,
	"item_id" integer NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "article_items_article_id_item_id_pk" PRIMARY KEY("article_id","item_id")
);
--> statement-breakpoint
CREATE TABLE "articles" (
	"id" serial PRIMARY KEY NOT NULL,
	"pack_id" text NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"lang" text NOT NULL,
	"state" text DEFAULT 'draft' NOT NULL,
	"author_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone,
	"corrected_at" timestamp with time zone,
	CONSTRAINT "articles_pack_id_slug_unique" UNIQUE("pack_id","slug"),
	CONSTRAINT "articles_lang_check" CHECK ("articles"."lang" in ('fr', 'en')),
	CONSTRAINT "articles_state_check" CHECK ("articles"."state" in ('draft', 'published')),
	CONSTRAINT "articles_body_length_check" CHECK (char_length("articles"."body") <= 60000),
	CONSTRAINT "articles_slug_check" CHECK ("articles"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length("articles"."slug") <= 100),
	CONSTRAINT "articles_published_at_check" CHECK (("articles"."state" = 'published') = ("articles"."published_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "article_items" ADD CONSTRAINT "article_items_article_id_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."articles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "article_items" ADD CONSTRAINT "article_items_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "articles" ADD CONSTRAINT "articles_pack_id_packs_id_fk" FOREIGN KEY ("pack_id") REFERENCES "public"."packs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "articles" ADD CONSTRAINT "articles_author_id_user_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "article_items_item_id_idx" ON "article_items" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "articles_pack_id_state_idx" ON "articles" USING btree ("pack_id","state");