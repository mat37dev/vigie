import { firstValue } from "@/inbox/params";
import { parseAxis, parseLang, parsePeriod, parseTag, type RetainedFilters } from "@/retained/params";

/**
 * The filters of a public pack page: those of the Retained page that say something about the items. The
 * author and review filters stay private, so a public address never carries them.
 */
export type PublicFilters = Pick<RetainedFilters, "axis" | "tag" | "lang" | "period">;

export type PublicPackView = PublicFilters & { page?: number };

/** Pack ids are slugs, like the folder names of the pack files. */
const PACK_ID_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const PACK_ID_MAX_LENGTH = 100;

/** A pack id as written in an address, or null when it cannot be one. */
export function parsePackId(value: unknown): string | null {
  return typeof value === "string" && value.length <= PACK_ID_MAX_LENGTH && PACK_ID_PATTERN.test(value)
    ? value
    : null;
}

/** The filters of a query string, against the pack's axis ids. Unknown, empty or malformed values are left out. */
export function parsePublicFilters(
  query: Record<string, string | string[] | undefined>,
  axes: readonly string[],
): PublicFilters {
  const filters: PublicFilters = {
    axis: parseAxis(firstValue(query.axis), axes),
    tag: parseTag(firstValue(query.tag)),
    lang: parseLang(firstValue(query.lang)),
    period: parsePeriod(firstValue(query.period)),
  };
  return Object.fromEntries(Object.entries(filters).filter(([, value]) => value !== undefined)) as PublicFilters;
}

/** Whether any filter is set. */
export function hasPublicFilters(filters: PublicFilters): boolean {
  return Boolean(filters.axis || filters.tag || filters.lang || filters.period);
}

/**
 * The query string of a public pack view, without the leading `?`: only what differs from the default, always
 * in the same order, so one view has one address. Empty for the unfiltered first page.
 */
export function publicPackQuery(view: PublicPackView = {}): string {
  const query = new URLSearchParams();
  const entries: Array<[string, string | undefined]> = [
    ["axis", view.axis],
    ["tag", view.tag],
    ["lang", view.lang],
    ["period", view.period],
    ["page", view.page && view.page > 1 ? String(view.page) : undefined],
  ];
  for (const [key, value] of entries) {
    if (value) {
      query.set(key, value);
    }
  }
  return query.toString();
}

/** Path of the public page of a pack, for a locale and a view. */
export function publicPackPath(locale: string, packId: string, view: PublicPackView = {}): string {
  const query = publicPackQuery(view);
  return `/${locale}/packs/${encodeURIComponent(packId)}${query ? `?${query}` : ""}`;
}

/** Path of the public page of a retained item, for a locale. */
export function publicItemPath(locale: string, itemId: number): string {
  return `/${locale}/items/${itemId}`;
}

/** Path of the public method page of a pack (its question, axes and sources), for a locale. */
export function publicMethodPath(locale: string, packId: string): string {
  return `/${locale}/packs/${encodeURIComponent(packId)}/method`;
}

/** Path of the public key dates page of a pack, for a locale. */
export function publicCalendarPath(locale: string, packId: string): string {
  return `/${locale}/packs/${encodeURIComponent(packId)}/calendar`;
}

/**
 * Path of the iCalendar feed of a pack's key dates, with its labels in the locale. It ends in `.ics`, so the
 * proxy leaves it alone, like the other files, and calendar apps recognise it.
 */
export function publicCalendarFeedPath(locale: string, packId: string): string {
  return `/${locale}/packs/${encodeURIComponent(packId)}/calendar.ics`;
}

/** Path of the home page, for a locale. */
export function publicHomePath(locale: string): string {
  return `/${locale}`;
}

/**
 * Path of the RSS feed of a pack, with its links in the locale. Like the calendar feed, it ends in a file
 * extension, so the proxy leaves it alone.
 */
export function publicFeedPath(locale: string, packId: string): string {
  return `/${locale}/packs/${encodeURIComponent(packId)}/feed.xml`;
}
