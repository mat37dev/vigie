import { addDays, startOfDay } from "@/digests/week";

/*
 * A period a member chooses, as whole days in Paris, both included: the figures of the export for the report. The
 * pages have windows of their own, which end now.
 */

/** Two `YYYY-MM-DD` days, the first and the last. */
export type DayPeriod = { from: string; to: string };

/** The instants a period covers: its first midnight in Paris, included, and the one after its last day, excluded. */
export function periodBounds({ from, to }: DayPeriod): { since: Date; until: Date } {
  return { since: startOfDay(from), until: startOfDay(addDays(to, 1)) };
}

/** A real day written `YYYY-MM-DD`, else null. */
export function parseDay(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return null;
  }
  // A day that does not exist, such as 2026-02-30, comes back as another day; so does a year before 100.
  try {
    return addDays(value, 0) === value ? value : null;
  } catch {
    return null;
  }
}

/** What is wrong with the period asked for: a day that does not exist, or an end before the start. */
export type PeriodError = "invalid" | "reversed";

/**
 * The period of a query string: from the start of the watch to today by default, and never past today. A wrong one is
 * reported rather than replaced, so nobody puts the figures of another period in a report; the days that come with an
 * error are those to show in the form.
 */
export function readPeriod(
  asked: { from?: string; to?: string },
  { start, today }: { start: string; today: string },
): DayPeriod & { error: PeriodError | null } {
  const from = asked.from ? parseDay(asked.from) : undefined;
  const to = asked.to ? parseDay(asked.to) : undefined;
  if (from === null || to === null) {
    return { from: from ?? start, to: to ?? today, error: "invalid" };
  }
  // Days are YYYY-MM-DD, so comparing the strings compares the days.
  const end = to === undefined || to > today ? today : to;
  const first = from ?? (start < end ? start : end);
  return first > end ? { from: first, to: to ?? today, error: "reversed" } : { from: first, to: end, error: null };
}
