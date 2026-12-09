CREATE TABLE "sheet_reviews" (
	"id" serial PRIMARY KEY NOT NULL,
	"item_id" integer NOT NULL,
	"requested_by" text,
	"request_note" text DEFAULT '' NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"answered_by" text,
	"answer_note" text DEFAULT '' NOT NULL,
	"answered_at" timestamp with time zone,
	CONSTRAINT "sheet_reviews_request_note_length_check" CHECK (char_length("sheet_reviews"."request_note") <= 300),
	CONSTRAINT "sheet_reviews_answer_note_length_check" CHECK (char_length("sheet_reviews"."answer_note") <= 300)
);
--> statement-breakpoint
ALTER TABLE "sheet_reviews" ADD CONSTRAINT "sheet_reviews_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sheet_reviews" ADD CONSTRAINT "sheet_reviews_requested_by_user_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sheet_reviews" ADD CONSTRAINT "sheet_reviews_answered_by_user_id_fk" FOREIGN KEY ("answered_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "sheet_reviews_open_item_unique" ON "sheet_reviews" USING btree ("item_id") WHERE "sheet_reviews"."answered_at" is null;--> statement-breakpoint
CREATE INDEX "sheet_reviews_item_id_idx" ON "sheet_reviews" USING btree ("item_id");