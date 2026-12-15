import { and, desc, gt, isNotNull, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { collectRuns } from "@/db/schema";

/*
 * Whether the scheduled collection is still running. GitHub delays or skips scheduled workflows and disables
 * them after 60 days without activity in the repository, and a self-hosted scheduler can stop, so the sources
 * page warns when nothing was collected for a while.
 */

/** A day, plus a margin for a late run. */
export const COLLECTION_LATE_AFTER_HOURS = 26;

const HOUR_MS = 60 * 60 * 1000;

/** When the last collection run ended (when it started, if no end was recorded); null when none was ever recorded. */
export async function getLastCollectionAt(db: Db): Promise<Date | null> {
  const [last] = await db
    .select({ at: sql<Date>`coalesce(${collectRuns.finishedAt}, ${collectRuns.startedAt})`.mapWith(collectRuns.startedAt) })
    .from(collectRuns)
    .orderBy(desc(sql`coalesce(${collectRuns.finishedAt}, ${collectRuns.startedAt})`))
    .limit(1);
  return last?.at ?? null;
}

/**
 * When the last successful collection run ended: one that finished, with at least one source read. A run that
 * crashed before its end was written, or where every source failed, does not count. Null when none succeeded.
 */
export async function getLastSuccessfulCollectionAt(db: Db): Promise<Date | null> {
  const [last] = await db
    .select({ at: collectRuns.finishedAt })
    .from(collectRuns)
    .where(and(isNotNull(collectRuns.finishedAt), gt(collectRuns.sourcesOk, 0)))
    .orderBy(desc(collectRuns.finishedAt))
    .limit(1);
  return last?.at ?? null;
}

/**
 * Whether collection is late: no run was ever recorded, or the last one ended more than
 * `COLLECTION_LATE_AFTER_HOURS` hours before `now`. A run dated after `now` (clock skew) is not late.
 */
export function isCollectionLate(lastCollectionAt: Date | null, now: Date): boolean {
  return lastCollectionAt === null || now.getTime() - lastCollectionAt.getTime() > COLLECTION_LATE_AFTER_HOURS * HOUR_MS;
}
