import { and, asc, eq, inArray, isNull, lt, ne, or, type SQL } from "drizzle-orm";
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

/** The excerpt of a discarded item is blanked this many days after the discard. */
export const DISCARDED_EXCERPT_RETENTION_DAYS = 90;

const DAY_MS = 24 * 60 * 60 * 1000;

/** How many items each rule touched. */
export type TidiedItems = { filteredDeleted: number; expired: number; excerptsBlanked: number };

/** Run every rule on the items of all the packs, as of `now`. */
export async function tidyItems(db: Db, now: Date): Promise<TidiedItems> {
  return {
    filteredDeleted: await deleteOldFiltered(db, now),
    expired: await expireUnsorted(db, now),
    excerptsBlanked: await blankDiscarded(db, now),
  };
}

function daysBefore(now: Date, days: number): Date {
  return new Date(now.getTime() - days * DAY_MS);
}

/**
 * Delete the items set aside long ago. Those that someone else is writing, such as another collection that is given
 * the link again, are left for the next run, as in `expireUnsorted`.
 */
async function deleteOldFiltered(db: Db, now: Date): Promise<number> {
  const due = db
    .select({ id: items.id })
    .from(items)
    .where(and(eq(items.state, "filtered"), lt(items.collectedAt, daysBefore(now, FILTERED_RETENTION_DAYS))))
    .orderBy(asc(items.id))
    .for("update", { skipLocked: true });
  const deleted = await db
    .delete(items)
    .where(and(inArray(items.id, due), eq(items.state, "filtered")))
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

/**
 * Blank for good the excerpt of the items discarded more than `DISCARDED_EXCERPT_RETENTION_DAYS` days ago: it is
 * private and no longer needed. That includes an item with a sheet, or cited by an article or a digest: those are
 * the work of a member, hold no excerpt, and stay as they are. Nothing else changes, and the row stays for the
 * counts. A discard without a date goes by the last time the item came to the inbox. The rows already blank are not
 * written again, and those that someone else is writing are left for the next run, as in `expireUnsorted`.
 */
async function blankDiscarded(db: Db, now: Date): Promise<number> {
  const limit = daysBefore(now, DISCARDED_EXCERPT_RETENTION_DAYS);
  const due = db
    .select({ id: items.id })
    .from(items)
    .where(
      and(
        eq(items.state, "discarded"),
        ne(items.excerpt, ""),
        or(
          lt(items.decidedAt, limit),
          and(
            isNull(items.decidedAt),
            lt(items.collectedAt, limit),
            or(isNull(items.inboxSince), lt(items.inboxSince, limit)),
          ),
        ),
      ),
    )
    .orderBy(asc(items.id))
    .for("no key update", { skipLocked: true });
  const blanked = await db
    .update(items)
    .set({ excerpt: "" })
    .where(and(inArray(items.id, due), eq(items.state, "discarded")))
    .returning({ id: items.id });
  return blanked.length;
}
