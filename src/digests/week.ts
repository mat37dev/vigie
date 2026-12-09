import { DISPLAY_TIME_ZONE } from "@/i18n/config";
import { todayIn } from "@/public/calendar";

/*
 * Digest weeks are ISO weeks, Monday to Sunday, in Paris time: the team works from France, so an item kept on
 * Sunday at 23:30 in Paris belongs to that week, whatever the hour in UTC. A week is named by its Monday,
 * `YYYY-MM-DD`.
 */

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** A `YYYY-MM-DD` day as a date at midnight UTC, for day arithmetic that no time zone can shift. */
function utcDay(day: string): Date {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date));
}

/** The day `count` days after `day` (before it when negative). */
export function addDays(day: string, count: number): string {
  const date = utcDay(day);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

/** The Monday of the week holding `day`. */
export function mondayOf(day: string): string {
  // getUTCDay counts from Sunday (0); ISO weeks start on Monday.
  const weekday = (utcDay(day).getUTCDay() + 6) % 7;
  return addDays(day, -weekday);
}

/** The week `now` falls in, in Paris time, named by its Monday. */
export function currentWeek(now: Date): string {
  return mondayOf(todayIn(now));
}

/** A week as written in an address or a form: a real Monday, else null. */
export function parseWeek(value: unknown): string | null {
  if (typeof value !== "string" || !DAY_PATTERN.test(value)) {
    return null;
  }
  // A day that does not exist, such as 2026-02-30, comes back as another day.
  return utcDay(value).toISOString().slice(0, 10) === value && mondayOf(value) === value ? value : null;
}

/** How far ahead of UTC the time zone is at `instant`, in milliseconds (one or two hours in Paris). */
function zoneOffset(instant: Date, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(instant)
      .map((part) => [part.type, part.value]),
  );
  const wall = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return wall - Math.floor(instant.getTime() / 1000) * 1000;
}

/** The instant a day starts in the time zone. Paris changes its clocks at night, never at midnight. */
export function startOfDay(day: string, timeZone: string = DISPLAY_TIME_ZONE): Date {
  const midnightUtc = utcDay(day).getTime();
  const guess = midnightUtc - zoneOffset(new Date(midnightUtc), timeZone);
  // The offset at the guess is the one of that midnight, even when the clocks changed in between.
  return new Date(midnightUtc - zoneOffset(new Date(guess), timeZone));
}

/** The instants a week covers: from its Monday at midnight in Paris, included, to the next Monday, excluded. */
export function weekBounds(week: string, timeZone: string = DISPLAY_TIME_ZONE): { start: Date; end: Date } {
  return { start: startOfDay(week, timeZone), end: startOfDay(addDays(week, 7), timeZone) };
}

/** A week for the locale, by its Monday, such as "7 décembre 2026"; the caller words it ("Week of …"). */
export function formatWeek(week: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(utcDay(week));
}
