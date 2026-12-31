-- "items" is locked before "item_reads", as the purge of the filtered items does: the generated order could deadlock with it.
CREATE INDEX "items_pack_id_collected_at_idx" ON "items" USING btree ("pack_id","collected_at");--> statement-breakpoint
CREATE INDEX "items_retained_pack_id_decided_at_idx" ON "items" USING btree ("pack_id","decided_at" DESC NULLS LAST,"id" DESC NULLS FIRST) WHERE "items"."state" = 'retained';--> statement-breakpoint
CREATE INDEX "items_pack_id_shown_at_idx" ON "items" USING btree ("pack_id",coalesce("published_at", "collected_at") desc,"id" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "items_decided_by_decided_at_idx" ON "items" USING btree ("decided_by","decided_at");--> statement-breakpoint
CREATE INDEX "items_filtered_collected_at_idx" ON "items" USING btree ("collected_at") WHERE "items"."state" = 'filtered';--> statement-breakpoint
CREATE INDEX "item_reads_item_id_idx" ON "item_reads" USING btree ("item_id");