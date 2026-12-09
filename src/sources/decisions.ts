import { eq, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { items } from "@/db/schema";

/**
 * How many items of a source are in each state, all time. The decisions are read from the items themselves, so
 * a return to the inbox or a new keep moves the counts at once: there is no tally to keep in step.
 */
export type SourceDecisionCounts = {
  sourceId: string;
  /** Kept by a member. */
  retained: number;
  /** Discarded by a member. */
  discarded: number;
  /** In the inbox, not sorted yet. */
  new: number;
  /** Set aside by the pack's terms when collected; no member saw them. */
  filtered: number;
};

/**
 * The counts of every source of a pack that has at least one item, by source id. A source with no item is
 * absent: read it as zero everywhere. Shared by the public method page and the readjustment of a pack.
 */
export async function countDecisionsBySource(db: Db, packId: string): Promise<Map<string, SourceDecisionCounts>> {
  const rows = await db
    .select({
      sourceId: items.sourceId,
      retained: sql<number>`count(*) filter (where ${items.state} = 'retained')::int`,
      discarded: sql<number>`count(*) filter (where ${items.state} = 'discarded')::int`,
      new: sql<number>`count(*) filter (where ${items.state} = 'new')::int`,
      filtered: sql<number>`count(*) filter (where ${items.state} = 'filtered')::int`,
    })
    .from(items)
    .where(eq(items.packId, packId))
    .groupBy(items.sourceId);
  return new Map(rows.map((row) => [row.sourceId, row]));
}

/**
 * The share of a source's sorted items that members kept: retained / (retained + discarded), between 0 and 1.
 * Items still in the inbox and those the terms set aside were never judged, so they stay out. Null when
 * nothing has been sorted yet.
 */
export function retentionRate(counts: Pick<SourceDecisionCounts, "retained" | "discarded">): number | null {
  const sorted = counts.retained + counts.discarded;
  return sorted === 0 ? null : counts.retained / sorted;
}
