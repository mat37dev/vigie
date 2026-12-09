import { DISPLAY_TIME_ZONE } from "@/i18n/config";
import { localized } from "@/inbox/format";
import { type KeyDate, keyDateDays, type PackConfig } from "@/packs/schema";
import { buildIcs } from "./ics";
import { publicCalendarPath } from "./params";

/** A key date with its first and last day resolved, both included, as `YYYY-MM-DD`. */
export type CalendarEntry = KeyDate & { start: string; end: string };

export type CalendarSplit = {
  /** The dates not over yet, ongoing ones included, the soonest first. */
  upcoming: CalendarEntry[];
  /** The dates over, the latest first. */
  past: CalendarEntry[];
};

/** Today in the display time zone, as `YYYY-MM-DD`: a key date is a day in France, not an instant. */
export function todayIn(now: Date, timeZone: string = DISPLAY_TIME_ZONE): string {
  // The Canadian English format is the ISO one, `2026-12-09`.
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/**
 * Sorts the key dates of a pack around `today`: those that end today or later are upcoming, the soonest start
 * first; the others are past, the latest end first. Ties keep a stable order, by id.
 */
export function splitKeyDates(dates: readonly KeyDate[], today: string): CalendarSplit {
  const entries = dates.map((entry): CalendarEntry => ({ ...entry, ...keyDateDays(entry) }));
  const byId = (a: CalendarEntry, b: CalendarEntry) => a.id.localeCompare(b.id);
  const upcoming = entries
    .filter((entry) => entry.end >= today)
    .sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end) || byId(a, b));
  const past = entries
    .filter((entry) => entry.end < today)
    .sort((a, b) => b.end.localeCompare(a.end) || b.start.localeCompare(a.start) || byId(a, b));
  return { upcoming, past };
}

/**
 * Where `today` falls in a key date: on its only day ("today"), within its days when it lasts several, such as
 * a conference week under way ("ongoing"), or outside it (null).
 */
export function dayStatus(entry: { start: string; end: string }, today: string): "today" | "ongoing" | null {
  if (today < entry.start || today > entry.end) {
    return null;
  }
  return entry.start === entry.end ? "today" : "ongoing";
}

/** A `YYYY-MM-DD` day as a date at midnight UTC, to format it without a time zone shifting it. */
function utcDay(day: string): Date {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date));
}

/** A key date for the locale: "10 déc. 2026", or a range such as "2–4 juin 2027" when it lasts several days. */
export function formatKeyDate(entry: { start: string; end: string }, locale: string): string {
  const format = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" });
  return entry.start === entry.end
    ? format.format(utcDay(entry.start))
    : format.formatRange(utcDay(entry.start), utcDay(entry.end));
}

type FeedInput = {
  pack: { id: string; config: PackConfig };
  locale: string;
  /** The site's origin, such as `https://example.org`. */
  origin: string;
  /** The calendar's name in the locale. */
  name: string;
  stamp: Date;
};

/**
 * The iCalendar feed of a pack's key dates, in the locale, the earliest first. An event links to its own page
 * when the pack file gives one, else to the pack's calendar page.
 */
export function packCalendarIcs({ pack, locale, origin, name, stamp }: FeedInput): string {
  const axes = new Map(pack.config.axes.map((axis) => [axis.id, localized(axis.name, locale)]));
  const page = `${origin}${publicCalendarPath(locale, pack.id)}`;
  // With the earliest possible day as today, every date is upcoming: the soonest first.
  const events = splitKeyDates(pack.config.dates ?? [], "")
    .upcoming.map((entry) => ({
      id: entry.id,
      start: entry.start,
      end: entry.end,
      summary: localized(entry.label, locale),
      // Parsed again so the address is written normalised, with nothing a content line cannot hold.
      url: entry.link ? new URL(entry.link).href : page,
      category: entry.axis ? axes.get(entry.axis) : undefined,
    }));
  return buildIcs({ packId: pack.id, host: new URL(origin).hostname, name, stamp, events });
}
