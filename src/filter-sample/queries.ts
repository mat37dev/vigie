import { and, asc, eq, exists, gte, isNotNull, isNull, lt, lte, notExists, or, sql } from "drizzle-orm";
import type { ItemFormat } from "@/collect/format";
import type { Db } from "@/db/client";
import { user } from "@/db/auth-schema";
import { filterSamples, itemReads, items, sources } from "@/db/schema";
import { currentWeek } from "@/digests/week";
import { sourceName } from "@/inbox/queries";
import type { ReviewedCounts } from "./estimate";

/*
 * What the filter misses. Each week, items the terms set aside are drawn at random for the members to look at; one
 * that should have come in is rescued, which counts as a miss of the filter. The draw is stored, so everybody sees
 * the same sample all week, and the misses stay counted whatever becomes of the items.
 */

/** How many items a sample holds, or fewer when fewer were set aside. */
export const SAMPLE_SIZE = 20;

/** The items drawn were collected at most this many days before the draw. */
export const SAMPLE_WINDOW_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

export type SampledItem = {
  id: number;
  title: string;
  url: string;
  excerpt: string;
  publishedAt: Date | null;
  collectedAt: Date;
  sourceName: string;
  axes: string[];
  format: ItemFormat;
  /** `letIn`: new terms, another source or a link added by hand let the item in since the draw. That is no rescue. */
  status: "setAside" | "rescued" | "letIn";
  /** The name of the member who rescued it; null when nobody did, or once the account is deleted. */
  rescuedBy: string | null;
  rescuedAt: Date | null;
};

/** Who marked a sample reviewed, and when. The name is null once the account is deleted. */
export type SampleReview = { by: string | null; at: Date };

/** The sample of a week, named by its Monday. `drawnAt` is null when there was nothing to draw. */
export type FilterSample = { week: string; drawnAt: Date | null; review: SampleReview | null; items: SampledItem[] };

/**
 * The sample of the pack for the week of `now` (Monday to Sunday, in Paris), drawn the first time it is asked for.
 * Nothing is drawn, and nothing written, while the filter set nothing aside in the last days: the next visit tries
 * again. An item is drawn once at most, so the sample of the next week never shows it again.
 */
export async function getFilterSample(db: Db, packId: string, now: Date): Promise<FilterSample> {
  const week = currentWeek(now);
  const sample = await readSample(db, packId, week);
  if (sample.drawnAt !== null) {
    return sample;
  }
  await drawSample(db, packId, week, now);
  return readSample(db, packId, week);
}

async function readSample(db: Db, packId: string, week: string): Promise<FilterSample> {
  const ofWeek = and(eq(filterSamples.packId, packId), eq(filterSamples.week, week));
  const [[draw], [review], rows] = await Promise.all([
    // Apart from the items: the draw is known even if none of them is left.
    db.select({ at: filterSamples.drawnAt }).from(filterSamples).where(ofWeek).limit(1),
    db
      .select({ by: user.name, at: sql<Date>`${filterSamples.reviewedAt}`.mapWith(filterSamples.reviewedAt) })
      .from(filterSamples)
      .leftJoin(user, eq(filterSamples.reviewedBy, user.id))
      .where(and(ofWeek, isNotNull(filterSamples.reviewedAt)))
      .limit(1),
    db
      .select({
        id: items.id,
        title: items.title,
        url: items.url,
        excerpt: items.excerpt,
        publishedAt: items.publishedAt,
        collectedAt: items.collectedAt,
        sourceName: sourceName(),
        axes: items.axes,
        format: items.format,
        state: items.state,
        rescuedBy: user.name,
        rescuedAt: filterSamples.rescuedAt,
      })
      .from(filterSamples)
      .innerJoin(items, eq(filterSamples.itemId, items.id))
      .innerJoin(sources, eq(items.sourceId, sources.id))
      .leftJoin(user, eq(filterSamples.rescuedBy, user.id))
      .where(ofWeek)
      .orderBy(asc(filterSamples.id)),
  ]);
  return {
    week,
    drawnAt: draw?.at ?? null,
    review: review ?? null,
    items: rows.map(({ state, ...row }) => ({
      ...row,
      status: row.rescuedAt !== null ? "rescued" : state === "filtered" ? "setAside" : "letIn",
    })),
  };
}

/** Until the end of the transaction, no other sample is drawn or marked reviewed. */
async function lockSamples(tx: Pick<Db, "execute">): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('vigie:filter-sample'))`);
}

async function drawSample(db: Db, packId: string, week: string, now: Date): Promise<void> {
  await db.transaction(async (tx) => {
    // Two members who open the page at once draw one after the other: the second then finds the sample drawn.
    await lockSamples(tx);
    const [already] = await tx
      .select({ id: filterSamples.id })
      .from(filterSamples)
      .where(and(eq(filterSamples.packId, packId), eq(filterSamples.week, week)))
      .limit(1);
    if (already) {
      return;
    }
    const picked = await tx
      .select({ itemId: items.id, sourceId: items.sourceId })
      .from(items)
      .where(
        and(
          eq(items.packId, packId),
          eq(items.state, "filtered"),
          gte(items.collectedAt, new Date(now.getTime() - SAMPLE_WINDOW_DAYS * DAY_MS)),
          lte(items.collectedAt, now),
          notExists(tx.select({ one: sql`1` }).from(filterSamples).where(eq(filterSamples.itemId, items.id))),
        ),
      )
      .orderBy(sql`random()`)
      .limit(SAMPLE_SIZE)
      // Nothing can delete an item between its choice and its record.
      .for("key share");
    if (picked.length > 0) {
      await tx.insert(filterSamples).values(picked.map((item) => ({ ...item, packId, week, drawnAt: now })));
    }
  });
}

/**
 * Moves an item of a sample to the inbox and records it as a miss of the filter. It arrives like a new item: unread,
 * with its wait starting now. The rest does not change: its source, its axes, the terms found, and the daily
 * statistics, where the filter did set it aside. False when the item was never drawn or is no longer set aside.
 */
export async function rescueItem(db: Db, itemId: number, userId: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    // The item first: when two members press the button at once, the second waits here, then finds it let in.
    const [item] = await tx
      .select({ id: items.id })
      .from(items)
      .where(and(eq(items.id, itemId), eq(items.state, "filtered")))
      .for("update");
    if (!item) {
      return false;
    }
    const [miss] = await tx
      .update(filterSamples)
      .set({ rescuedBy: userId, rescuedAt: sql`now()` })
      .where(and(eq(filterSamples.itemId, itemId), isNull(filterSamples.rescuedAt)))
      .returning({ id: filterSamples.id });
    if (!miss) {
      return false;
    }
    await tx.update(items).set({ state: "new", inboxSince: sql`now()` }).where(eq(items.id, itemId));
    // It may have been read before the terms changed and set it aside.
    await tx.delete(itemReads).where(eq(itemReads.itemId, itemId));
    return true;
  });
}

/**
 * Marks the sample of a pack and a week reviewed: a member looked at every item. The items they could judge, that is
 * those still set aside and those rescued, count from now on in the share of misses, whatever becomes of them; a later
 * rescue still makes one a miss. One that new terms, another source or a link added by hand let in before stays out:
 * it could not be rescued any more, and would count as a good decision of the filter. The first review stands: false
 * when there is one, or nothing to review.
 */
export async function reviewSample(
  db: Db,
  { packId, week, userId }: { packId: string; week: string; userId: string },
): Promise<boolean> {
  return db.transaction(async (tx) => {
    // Two members who press the button at once: the second waits, then finds the sample reviewed.
    await lockSamples(tx);
    const ofWeek = and(eq(filterSamples.packId, packId), eq(filterSamples.week, week));
    const [already] = await tx
      .select({ id: filterSamples.id })
      .from(filterSamples)
      .where(and(ofWeek, isNotNull(filterSamples.reviewedAt)))
      .limit(1);
    if (already) {
      return false;
    }
    const setAside = tx
      .select({ one: sql`1` })
      .from(items)
      .where(and(eq(items.id, filterSamples.itemId), eq(items.state, "filtered")));
    const reviewed = await tx
      .update(filterSamples)
      .set({ reviewedBy: userId, reviewedAt: sql`now()` })
      .where(and(ofWeek, or(isNotNull(filterSamples.rescuedAt), exists(setAside))))
      .returning({ id: filterSamples.id });
    return reviewed.length > 0;
  });
}

/**
 * What the reviewed samples of a pack hold, all weeks together, with the first and the last of these weeks. Read from
 * the rows of the samples alone: it does not move when an item is sorted, purged, merged or let in by new terms.
 */
export async function countReviewed(
  db: Db,
  packId: string,
): Promise<ReviewedCounts & { firstWeek: string | null; lastWeek: string | null }> {
  const [counts] = await db
    .select({
      weeks: sql<number>`count(distinct ${filterSamples.week})::int`,
      reviewed: sql<number>`count(*)::int`,
      rescued: sql<number>`count(${filterSamples.rescuedAt})::int`,
      firstWeek: sql<string | null>`min(${filterSamples.week})::text`,
      lastWeek: sql<string | null>`max(${filterSamples.week})::text`,
    })
    .from(filterSamples)
    .where(and(eq(filterSamples.packId, packId), isNotNull(filterSamples.reviewedAt)));
  return counts;
}

/**
 * How many items members rescued since `since` (and before `until`), by the source the filter took them from; a source
 * with none is absent.
 */
export async function countMissesBySource(db: Db, packId: string, since: Date, until?: Date): Promise<Map<string, number>> {
  const rows = await db
    .select({ sourceId: filterSamples.sourceId, count: sql<number>`count(*)::int` })
    .from(filterSamples)
    .where(
      and(
        eq(filterSamples.packId, packId),
        gte(filterSamples.rescuedAt, since),
        until && lt(filterSamples.rescuedAt, until),
      ),
    )
    .groupBy(filterSamples.sourceId);
  return new Map(rows.map((row) => [row.sourceId, row.count]));
}
