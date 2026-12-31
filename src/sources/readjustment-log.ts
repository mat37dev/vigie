import { and, eq, ne, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { items, sources, sourceStats } from "@/db/schema";
import { addDays } from "@/digests/week";
import { DISPLAY_TIME_ZONE } from "@/i18n/config";
import type { PackConfig, Readjustment } from "@/packs/schema";
import { todayIn } from "@/public/calendar";

/*
 * The log of the readjustments of a pack: which sources came and went, and why. The days come from the database,
 * which dates each source at the collection that follows a merge; the reasons come from the pack file. It is
 * public: names and counts only, never an item, an excerpt or an owner.
 */

/** How many days up to its removal, that day included, the figures of a removed source cover. */
export const REMOVED_WINDOW_DAYS = 30;

/**
 * How many days after its pull request a change may reach the database and still be put under it. The collector
 * copies the pack files, so a merge usually shows the same day or the next one; two days forgive a missed run.
 */
export const MAX_SYNC_DELAY_DAYS = 2;

/** What the database knows of a source of the pack, and what it gave before it was removed. */
export type SourceChange = {
  id: string;
  name: string;
  firstSeenAt: Date;
  removedAt: Date | null;
  /** Whether the collector took anything from it in its last days; false while it is in the pack. */
  collected: boolean;
  /** Items members kept in its last days, by the date of the decision; 0 while it is in the pack. */
  retained: number;
  /** Items members kept or discarded in its last days; 0 while it is in the pack. */
  sorted: number;
};

export type AddedSource = Pick<SourceChange, "id" | "name">;
export type RemovedSource = Pick<SourceChange, "id" | "name" | "collected" | "retained" | "sorted">;

/** The changes of one day. */
export type ReadjustmentLogEntry = {
  /** `YYYY-MM-DD` in Paris: the day of the pull request, or the day the database saw the change without one. */
  day: string;
  /** The pull requests of that day, the newest first; empty when the pack file says nothing of the change. */
  notes: Array<Pick<Readjustment, "pr" | "summary">>;
  /** By name. */
  added: AddedSource[];
  /** By name. */
  removed: RemovedSource[];
};

/**
 * Builds the log, the newest day first.
 *
 * - The sources that came on the first day of the pack are its creation, not a readjustment.
 * - A change goes under the latest pull request of its day or of the days just before (`MAX_SYNC_DELAY_DAYS`);
 *   without one it stands on its own day.
 * - A pull request with no change in the database stays, with its summary alone: it changed the keywords, or it
 *   removed a source that has come back since, whose removal date is gone.
 * - Sources removed because the whole pack was archived were not readjusted.
 */
export function buildReadjustmentLog({
  sources: changes,
  readjustments = [],
  archivedAt,
}: {
  sources: readonly SourceChange[];
  readjustments?: readonly Readjustment[];
  archivedAt: Date | null;
}): ReadjustmentLogEntry[] {
  const entries = new Map<string, ReadjustmentLogEntry>();
  const entryOf = (day: string): ReadjustmentLogEntry => {
    const entry = entries.get(day) ?? { day, notes: [], added: [], removed: [] };
    entries.set(day, entry);
    return entry;
  };

  for (const { date, pr, summary } of [...readjustments].sort((a, b) => b.pr - a.pr)) {
    entryOf(date).notes.push({ pr, summary });
  }

  // Days are YYYY-MM-DD, so comparing the strings compares the days.
  const noteDays = readjustments.map((entry) => entry.date).sort().reverse();
  const entryOfChange = (moment: Date): ReadjustmentLogEntry => {
    const day = todayIn(moment);
    const earliest = addDays(day, -MAX_SYNC_DELAY_DAYS);
    return entryOf(noteDays.find((noteDay) => noteDay <= day && noteDay >= earliest) ?? day);
  };

  const creationDay = changes.map((source) => todayIn(source.firstSeenAt)).sort()[0];
  const byName = [...changes].sort((a, b) => a.name.localeCompare(b.name, "fr") || a.id.localeCompare(b.id));
  for (const { id, name, firstSeenAt, removedAt, collected, retained, sorted } of byName) {
    if (todayIn(firstSeenAt) !== creationDay) {
      entryOfChange(firstSeenAt).added.push({ id, name });
    }
    if (removedAt !== null && removedAt.getTime() !== archivedAt?.getTime()) {
      entryOfChange(removedAt).removed.push({ id, name, collected, retained, sorted });
    }
  }

  return [...entries.values()].sort((a, b) => b.day.localeCompare(a.day));
}

/**
 * The sources of a pack with their dates and, for the removed ones, the figures of their last 30 days. The source
 * of the items added by hand is left out: it is no choice of the pack.
 */
export async function listSourceChanges(db: Db, packId: string): Promise<SourceChange[]> {
  const removedDay = sql`(${sources.removedAt} at time zone ${DISPLAY_TIME_ZONE})::date`;
  const firstDay = sql`(${removedDay} - ${REMOVED_WINDOW_DAYS - 1}::int)`;
  const inWindow = sql`${items.decidedAt} >= (${firstDay}::timestamp at time zone ${DISPLAY_TIME_ZONE}) and ${items.decidedAt} <= ${sources.removedAt}`;
  return db
    .select({
      id: sources.id,
      name: sources.name,
      firstSeenAt: sources.firstSeenAt,
      removedAt: sources.removedAt,
      // For a source still in the pack, the window is null and matches nothing.
      collected: sql<boolean>`exists (
        select 1 from ${sourceStats}
        where ${sourceStats.sourceId} = ${sources.id} and ${sourceStats.day} >= ${firstDay}
          and ${sourceStats.newCount} + ${sourceStats.filteredCount} + ${sourceStats.duplicateCount} > 0
      )`,
      retained: sql<number>`count(*) filter (where ${items.state} = 'retained')::int`,
      sorted: sql<number>`count(${items.id})::int`,
    })
    .from(sources)
    .leftJoin(
      items,
      and(eq(items.sourceId, sources.id), sql`${items.state} in ('retained', 'discarded')`, inWindow),
    )
    .where(and(eq(sources.packId, packId), ne(sources.type, "manual")))
    .groupBy(sources.id)
    .orderBy(sources.id);
}

/** The log of a pack, from the database and the copy of its file kept there. */
export async function getReadjustmentLog(
  db: Db,
  pack: { id: string; config: Pick<PackConfig, "readjustments">; archivedAt: Date | null },
): Promise<ReadjustmentLogEntry[]> {
  return buildReadjustmentLog({
    sources: await listSourceChanges(db, pack.id),
    readjustments: pack.config.readjustments,
    archivedAt: pack.archivedAt,
  });
}
