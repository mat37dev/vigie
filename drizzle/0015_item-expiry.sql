ALTER TABLE "items" DROP CONSTRAINT "items_state_check";--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "inbox_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_state_check" CHECK ("items"."state" in ('new', 'filtered', 'discarded', 'retained', 'expired'));