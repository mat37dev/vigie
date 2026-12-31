/*
 * What a member has to do, as the "Today" page lists it. The thresholds are written here only, so they are easy
 * to change.
 */

/** A new item waiting for longer than this many days is counted as late. */
export const SORT_LATE_AFTER_DAYS = 4;

/** The page warns of the unsorted items that expire within this many days (see `UNSORTED_RETENTION_DAYS`). */
export const EXPIRY_NOTICE_DAYS = 7;

/** The digest of the week joins the tasks of the day from this weekday on (Monday is 1, so Thursday). */
export const DIGEST_DUE_FROM_WEEKDAY = 4;

/** One task of the "Today" page. A pack task carries its pack; the review and sources tasks cover every pack. */
export type TodayTask = {
  kind: "sort" | "crossCheck" | "review" | "digest" | "sources" | "readjust";
  count: number;
  /** For sorting: how many of the new items wait for longer than `SORT_LATE_AFTER_DAYS` days. */
  late?: number;
  /** For sorting: how many of the new items expire within `EXPIRY_NOTICE_DAYS` days. */
  expiring?: number;
  /** For the sources to look at: how many are down, and how many of the official feed are silent. */
  down?: number;
  silent?: number;
  packId?: string;
  /** For the readjustment: the day it falls, `YYYY-MM-DD`. */
  due?: string;
  when: "today" | "week" | "later";
  done: boolean;
};

/** The day of a calendar month after `day`, kept to the last day of a shorter month (31 January → 28 February). */
function oneMonthAfter(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  // Day 0 of the month after next is the last day of next month.
  const lastOfNext = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(date, lastOfNext))).toISOString().slice(0, 10);
}

/** When the sources of a pack are next to be readjusted, a month after the last time, and whether that day has come. */
export function nextReadjustment(readjusted: string | undefined, today: string): { due: string | null; overdue: boolean } {
  if (readjusted === undefined) {
    return { due: null, overdue: false };
  }
  const due = oneMonthAfter(readjusted);
  return { due, overdue: today >= due };
}

/** The ISO weekday of a `YYYY-MM-DD` day: Monday is 1, Sunday is 7. */
export function weekdayOf(day: string): number {
  const [year, month, date] = day.split("-").map(Number);
  return ((new Date(Date.UTC(year, month - 1, date)).getUTCDay() + 6) % 7) + 1;
}
