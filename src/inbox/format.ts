/** A `{ fr, en }` pair of strings from a pack file, in the given locale (French unless it is English). */
export function localized(value: { fr: string; en: string }, locale: string): string {
  return locale === "en" ? value.en : value.fr;
}

/** A calendar date for the locale. UTC, so the result does not depend on the server's time zone. */
export function formatDate(date: Date, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(date);
}

/** A date and time for the locale, in UTC. */
export function formatDateTime(date: Date, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(date);
}
