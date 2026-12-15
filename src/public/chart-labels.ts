/** A `YYYY-MM-DD` day written short for the bars of a chart, such as "9 déc." or "Dec 9". */
export function shortDay(day: string, locale: string): string {
  const [year, month, date] = day.split("-").map(Number);
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC" }).format(
    new Date(Date.UTC(year, month - 1, date)),
  );
}
