import type { DayPeriod } from "@/stats/period";

/** The files the report exports to: the last part of their address. */
export type ReportFormat = "csv" | "markdown";

export type ReportView = { pack?: string } & Partial<DayPeriod>;

function reportQuery({ pack, from, to }: ReportView): string {
  const query = new URLSearchParams();
  if (pack) query.set("pack", pack);
  if (from) query.set("from", from);
  if (to) query.set("to", to);
  return query.size > 0 ? `?${query}` : "";
}

/** Path of the export page for the report. */
export function reportPath(locale: string, view: ReportView = {}): string {
  return `/${locale}/app/report${reportQuery(view)}`;
}

/** Path of the file of a pack over a period. */
export function reportFilePath(locale: string, format: ReportFormat, view: { pack: string } & DayPeriod): string {
  return `/${locale}/app/report/${format}${reportQuery(view)}`;
}
