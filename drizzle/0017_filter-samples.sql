CREATE TABLE "filter_samples" (
	"id" serial PRIMARY KEY NOT NULL,
	"pack_id" text NOT NULL,
	"week" date NOT NULL,
	"item_id" integer,
	"source_id" text NOT NULL,
	"drawn_at" timestamp with time zone DEFAULT now() NOT NULL,
	"rescued_by" text,
	"rescued_at" timestamp with time zone,
	CONSTRAINT "filter_samples_item_id_unique" UNIQUE("item_id")
);
--> statement-breakpoint
ALTER TABLE "filter_samples" ADD CONSTRAINT "filter_samples_pack_id_packs_id_fk" FOREIGN KEY ("pack_id") REFERENCES "public"."packs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "filter_samples" ADD CONSTRAINT "filter_samples_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "filter_samples" ADD CONSTRAINT "filter_samples_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."sources"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "filter_samples" ADD CONSTRAINT "filter_samples_rescued_by_user_id_fk" FOREIGN KEY ("rescued_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "filter_samples_pack_id_week_idx" ON "filter_samples" USING btree ("pack_id","week");