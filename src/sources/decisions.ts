import { and, eq, gte, lt, sql, type SQL } from "drizzle-orm";
import type { Db } from "@/db/client";
import { items } from "@/db/schema";
import { DISCARD_REASONS, type DiscardReason } from "@/inbox/reasons";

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
  /** Left the inbox because nobody sorted them in time. */
  expired: number;
};

/**
 * The counts of every source of a pack that has at least one item, by source id. A source with no item is
 * absent: read it as zero everywhere. Shared by the public method page (all time) and the readjustment table of
 * a pack (over a window), so both read the decisions the same way.
 *
 * With `since`, the kept, discarded and expired counts only take what happened at or after that moment, and before
 * `until` when it is given (by `decided_at`); the inbox and set-aside counts stay the current state, since those items
 * carry no such date.
 */
export async function countDecisionsBySource(
  db: Db,
  packId: string,
  opts: { since?: Date; until?: Date } = {},
): Promise<Map<string, SourceDecisionCounts>> {
  const decided: SQL =
    and(opts.since && gte(items.decidedAt, opts.since), opts.until && lt(items.decidedAt, opts.until)) ?? sql`true`;
  const rows = await db
    .select({
      sourceId: items.sourceId,
      retained: sql<number>`count(*) filter (where ${items.state} = 'retained' and ${decided})::int`,
      discarded: sql<number>`count(*) filter (where ${items.state} = 'discarded' and ${decided})::int`,
      new: sql<number>`count(*) filter (where ${items.state} = 'new')::int`,
      filtered: sql<number>`count(*) filter (where ${items.state} = 'filtered')::int`,
      expired: sql<number>`count(*) filter (where ${items.state} = 'expired' and ${decided})::int`,
    })
    .from(items)
    .where(eq(items.packId, packId))
    .groupBy(items.sourceId);
  return new Map(rows.map((row) => [row.sourceId, row]));
}

/** How many discarded items were given each reason, and `none` for those that were given none. */
export type ReasonCounts = Record<DiscardReason | "none", number>;

/** No discard at all. */
export function noReasons(): ReasonCounts {
  return { ...(Object.fromEntries(DISCARD_REASONS.map((reason) => [reason, 0])) as Record<DiscardReason, number>), none: 0 };
}

/**
 * Why the items of each source discarded since `since` (and before `until`) were, by source id; a source with none is
 * absent. The counts of a source add up to its discarded items over the same window. Apart from the counts above, which the public pages
 * use too: the reasons stay in the private area.
 */
export async function countReasonsBySource(
  db: Db,
  packId: string,
  since: Date,
  until?: Date,
): Promise<Map<string, ReasonCounts>> {
  const rows = await db
    .select({ sourceId: items.sourceId, reason: items.discardReason, count: sql<number>`count(*)::int` })
    .from(items)
    .where(
      and(
        eq(items.packId, packId),
        eq(items.state, "discarded"),
        gte(items.decidedAt, since),
        until && lt(items.decidedAt, until),
      ),
    )
    .groupBy(items.sourceId, items.discardReason);
  const bySource = new Map<string, ReasonCounts>();
  for (const { sourceId, reason, count } of rows) {
    const counts = bySource.get(sourceId) ?? noReasons();
    counts[reason ?? "none"] = count;
    bySource.set(sourceId, counts);
  }
  return bySource;
}

/**
 * The share of a source's sorted items that members kept: retained / (retained + discarded), between 0 and 1.
 * Items still in the inbox, those that expired there and those the terms set aside were never judged, so they stay
 * out. Null when
 * nothing has been sorted yet.
 */
export function retentionRate(counts: Pick<SourceDecisionCounts, "retained" | "discarded">): number | null {
  const sorted = counts.retained + counts.discarded;
  return sorted === 0 ? null : counts.retained / sorted;
}
