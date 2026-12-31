import { asc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { type Source, sources, sourceStats } from "@/db/schema";
import type { SourceType } from "@/packs/schema";

/*
 * Which sources need someone to look at them: those that no longer answer, and those that answer but bring
 * nothing any more. The thresholds are written here only.
 */

/** A source is down when it was not read for this many days, whatever the number of attempts. */
export const DOWN_AFTER_DAYS = 2;

/**
 * ...and at least this many attempts in a row did not read it, whether they failed or its site asked to wait
 * (`Retry-After`): a source its site puts off for ever is not read either. One failure after a break of the
 * collection itself says nothing about the days before.
 */
export const DOWN_MIN_FAILURES = 2;

/** A source is silent when it brought nothing for this many days. */
export const SILENT_AFTER_DAYS = 60;

/**
 * A source that never brought anything is silent this many days after its first reading. A first reading takes
 * what was published in the 14 days before (`MAX_AGE_DAYS`), so the feed was then quiet for a month.
 */
export const NEVER_GAVE_AFTER_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * What the state of a source is read from. The days are UTC days, `YYYY-MM-DD`, from the daily statistics: they
 * outlive the items, whose filtered ones are deleted after 90 days.
 */
export type SourceRecord = Pick<
  Source,
  "type" | "firstSeenAt" | "removedAt" | "lastRunAt" | "lastSuccessAt" | "lastStatus" | "lastError" | "consecutiveFailures"
> & {
  /** The first day the source was read. */
  readSince: string | null;
  /** The last day it gave an item that passed the filter. */
  lastNewDay: string | null;
  /**
   * The last day it gave a link it had not given before, whatever became of it: a new item, one the terms set
   * aside, or a duplicate of another source. This is what tells a silent source from a noisy one.
   */
  lastGivenDay: string | null;
};

/**
 * - `down`: no attempt read it for `DOWN_AFTER_DAYS` days or more.
 * - `silent`: it answers, but brought nothing for `SILENT_AFTER_DAYS` days, or ever.
 * - `failing`: the last attempt failed, and it was read recently.
 * - `postponed`: the same, but its site asked to be tried again later: nothing to look at yet.
 * - `ok`: the last attempt succeeded. `unread`: never tried.
 *
 * `days` counts from the last reading (`down`) or from the last link (`silent`); `never` says there was none, and
 * the days then count from the day the source was added, or first read.
 */
export type SourceState =
  | { kind: "down" | "silent"; days: number; never: boolean }
  | { kind: "failing" | "postponed" | "ok" | "unread" };

/**
 * Whether a source can look dead when it gives nothing. Only a feed can: a source of events, such as filings or
 * stock moves, is quiet by nature.
 */
export function canLookDead(type: SourceType): boolean {
  return type === "rss";
}

/** The state of a source at `now`. A removed source is never down nor silent: nobody has to act on it. */
export function sourceState(source: SourceRecord, now: Date): SourceState {
  if (source.removedAt === null) {
    const down = outage(source, now);
    if (down) return down;
    const silent = silence(source);
    if (silent) return silent;
  }
  if (source.lastStatus === null) return { kind: "unread" };
  return { kind: source.lastStatus === "error" ? "failing" : source.lastStatus };
}

function outage(source: SourceRecord, now: Date): SourceState | null {
  if (source.lastStatus === null || source.lastStatus === "ok" || source.consecutiveFailures < DOWN_MIN_FAILURES) return null;
  const since = source.lastSuccessAt ?? source.firstSeenAt;
  const elapsed = now.getTime() - since.getTime();
  if (elapsed < DOWN_AFTER_DAYS * DAY_MS) return null;
  return { kind: "down", days: Math.floor(elapsed / DAY_MS), never: source.lastSuccessAt === null };
}

/**
 * The silence is measured up to the last successful reading, not up to now: while a source, or the collection
 * itself, is down, nobody knows whether it published.
 */
function silence(source: SourceRecord): SourceState | null {
  if (!canLookDead(source.type) || source.lastSuccessAt === null) return null;
  const never = source.lastGivenDay === null;
  const from = source.lastGivenDay ?? source.readSince ?? utcDay(source.firstSeenAt);
  const days = Math.round((Date.parse(utcDay(source.lastSuccessAt)) - Date.parse(from)) / DAY_MS);
  return days >= (never ? NEVER_GAVE_AFTER_DAYS : SILENT_AFTER_DAYS) ? { kind: "silent", days, never } : null;
}

/**
 * Whether what a source gives is all set aside by the terms, or already brought by others: it still gives links,
 * so it is not silent, but no item that passed the filter came from it for as long as a silent source.
 */
export function givesNothingNew(source: Pick<SourceRecord, "lastNewDay" | "lastGivenDay">): boolean {
  if (source.lastGivenDay === null) return false;
  if (source.lastNewDay === null) return true;
  return Date.parse(source.lastGivenDay) - Date.parse(source.lastNewDay) >= SILENT_AFTER_DAYS * DAY_MS;
}

const utcDay = (date: Date) => date.toISOString().slice(0, 10);

/**
 * Every source of the packs, removed ones and the source of the items added by hand included, with what its state
 * is read from, in name order. The days come from one query grouped by source.
 */
export async function listSourceRecords(db: Db, packIds: string[]) {
  if (packIds.length === 0) return [];
  const given = sql`${sourceStats.newCount} + ${sourceStats.filteredCount} + ${sourceStats.duplicateCount} > 0`;
  const activity = db
    .select({
      sourceId: sourceStats.sourceId,
      readSince: sql<string>`min(${sourceStats.day})::text`.as("read_since"),
      lastNewDay: sql<string | null>`(max(${sourceStats.day}) filter (where ${sourceStats.newCount} > 0))::text`.as("last_new_day"),
      lastGivenDay: sql<string | null>`(max(${sourceStats.day}) filter (where ${given}))::text`.as("last_given_day"),
    })
    .from(sourceStats)
    .groupBy(sourceStats.sourceId)
    .as("activity");
  return db
    .select({
      id: sources.id,
      packId: sources.packId,
      name: sources.name,
      owner: sources.owner,
      type: sources.type,
      showcase: sources.showcase,
      firstSeenAt: sources.firstSeenAt,
      removedAt: sources.removedAt,
      lastRunAt: sources.lastRunAt,
      lastSuccessAt: sources.lastSuccessAt,
      lastStatus: sources.lastStatus,
      lastError: sources.lastError,
      consecutiveFailures: sources.consecutiveFailures,
      retryAt: sources.retryAt,
      readSince: activity.readSince,
      lastNewDay: activity.lastNewDay,
      lastGivenDay: activity.lastGivenDay,
    })
    .from(sources)
    .leftJoin(activity, eq(activity.sourceId, sources.id))
    .where(inArray(sources.packId, packIds))
    .orderBy(asc(sources.name), asc(sources.id));
}
