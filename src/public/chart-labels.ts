/** A `YYYY-MM-DD` day written short for the bars of a chart, such as "9 déc." or "Dec 9". */
export function shortDay(day: string, locale: string): string {
  const [year, month, date] = day.split("-").map(Number);
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC" }).format(
    new Date(Date.UTC(year, month - 1, date)),
  );
}

/**
 * Whether the bar of a day has its date written under it: each of them up to ten days, one in five beyond, and the last
 * one unless its neighbour is written, since a date is wider than a bar on a phone.
 */
export function hasDayLabel(index: number, count: number): boolean {
  if (count <= 10 || index % 5 === 0) return true;
  return index === count - 1 && index % 5 !== 1;
}
