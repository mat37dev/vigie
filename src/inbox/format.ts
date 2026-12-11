import { DISPLAY_TIME_ZONE } from "@/i18n/config";

const ERROR_PREVIEW_MAX = 100;

/** A `{ fr, en }` pair of strings from a pack file, in the given locale (French unless it is English). */
export function localized(value: { fr: string; en: string }, locale: string): string {
  return locale === "en" ? value.en : value.fr;
}

/** A calendar date for the locale, in the display time zone. */
export function formatDate(date: Date, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: DISPLAY_TIME_ZONE }).format(date);
}

/** Names joined as a list of the locale: "A, B and C", "A, B et C". */
export function formatList(names: readonly string[], locale: string): string {
  return new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(names);
}

/** A date and time for the locale, in the display time zone, with the zone's short name. */
export function formatDateTime(date: Date, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: DISPLAY_TIME_ZONE,
    timeZoneName: "short",
  }).format(date);
}

/** The first line of an error, cut to a short preview; `truncated` says whether the full text has more. */
export function errorPreview(error: string): { preview: string; truncated: boolean } {
  const firstLine = error.trim().split(/\r?\n/, 1)[0] ?? "";
  const preview = firstLine.length > ERROR_PREVIEW_MAX ? `${firstLine.slice(0, ERROR_PREVIEW_MAX)}…` : firstLine;
  return { preview, truncated: preview !== error.trim() };
}
