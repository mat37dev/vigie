import { desc } from "drizzle-orm";
import type { Db } from "@/db/client";
import { collectRuns } from "@/db/schema";
import { isCollectionLate } from "./last-collection";

/** How many runs the sources page charts: about two weeks at the two runs a day GitHub really starts. */
export const RECENT_RUNS = 30;

export type RecentRun = {
  id: number;
  startedAt: Date;
  /** False when no end was recorded: the figures then mean nothing. */
  finished: boolean;
  /** Sources read, and sources that failed. One left to rest or postponed is in neither, so the total moves between runs. */
  ok: number;
  failed: number;
  /** Items that passed the filter. */
  added: number;
  /**
   * Whether no run was recorded for so long before this one that the page would have called the collection late. A
   * run is recorded at its end only: one that was cut short leaves no row, and shows as such a break or not at all.
   */
  afterBreak: boolean;
};

/**
 * The last runs, all packs together, from the oldest to the newest. Nothing deletes the runs, so the table has them
 * all; it does not say whether a run was scheduled or started by hand.
 */
export async function listRecentRuns(db: Db): Promise<RecentRun[]> {
  const rows = await db
    .select()
    .from(collectRuns)
    .orderBy(desc(collectRuns.startedAt), desc(collectRuns.id))
    .limit(RECENT_RUNS);
  rows.reverse();
  return rows.map((row, index) => {
    const before = rows[index - 1];
    return {
      id: row.id,
      startedAt: row.startedAt,
      finished: row.finishedAt !== null,
      ok: row.sourcesOk,
      failed: row.sourcesFailed,
      added: row.itemsNew,
      afterBreak: before !== undefined && isCollectionLate(before.finishedAt ?? before.startedAt, row.startedAt),
    };
  });
}
