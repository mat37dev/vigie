import { and, asc, eq, inArray, isNull, lt, or, type SQL } from "drizzle-orm";
import type { Db } from "@/db/client";
import { items } from "@/db/schema";

/*
 * The housekeeping of the items, at the end of each collection. One function per rule, with its limit in days;
 * `tidyItems` runs them all. Each rule is one statement of its own, so a run never holds the rows of a rule while
 * it waits for those of the next one.
 */

/** Items the terms set aside are deleted this many days after their collection. */
export const FILTERED_RETENTION_DAYS = 90;

/** An item nobody sorted leaves the inbox after this many days. The only place where the limit is written. */
export const UNSORTED_RETENTION_DAYS = 60;

const DAY_MS = 24 * 60 * 60 * 1000;

/** How many items each rule touched. */
export type TidiedItems = { filteredDeleted: number; expired: number };

/** Run every rule on the items of all the packs, as of `now`. */
export async function tidyItems(db: Db, now: Date): Promise<TidiedItems> {
  return {
    filteredDeleted: await deleteOldFiltered(db, now),
    expired: await expireUnsorted(db, now),
  };
}

function daysBefore(now: Date, days: number): Date {
  return new Date(now.getTime() - days * DAY_MS);
}

async function deleteOldFiltered(db: Db, now: Date): Promise<number> {
  const deleted = await db
    .delete(items)
    .where(and(eq(items.state, "filtered"), lt(items.collectedAt, daysBefore(now, FILTERED_RETENTION_DAYS))))
    .returning({ id: items.id });
  return deleted.length;
}

/**
 * The unsorted items that will have waited for more than `UNSORTED_RETENTION_DAYS` days, `inDays` days after `now`.
 * The wait starts at the collection, and starts again when the item comes back to the inbox (`inbox_since`): an
 * item put back late would otherwise leave at the next run, before anyone could sort it.
 */
export function expiresWithin(now: Date, inDays: number): SQL {
  const limit = daysBefore(now, UNSORTED_RETENTION_DAYS - inDays);
  return and(
    eq(items.state, "new"),
    lt(items.collectedAt, limit),
    or(isNull(items.inboxSince), lt(items.inboxSince, limit)),
  )!;
}

/**
 * Move the items left unsorted for too long to `expired`, and blank their excerpt for good: it is private and no
 * longer needed. The row stays, so that a source giving the link again does not bring it back. A row that someone
 * else is writing at this moment is skipped, and looked at again at the next run: a member sorting it wins, and
 * this statement never waits for a lock while it holds others.
 */
async function expireUnsorted(db: Db, now: Date): Promise<number> {
  const due = db
    .select({ id: items.id })
    .from(items)
    .where(expiresWithin(now, 0))
    .orderBy(asc(items.id))
    .for("no key update", { skipLocked: true });
  const expired = await db
    .update(items)
    .set({ state: "expired", excerpt: "", decidedAt: now })
    .where(and(inArray(items.id, due), eq(items.state, "new")))
    .returning({ id: items.id });
  return expired.length;
}
