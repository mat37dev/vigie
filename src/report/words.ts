/** A translator of one namespace of the messages, as `getTranslations` gives it. */
export type Translate = (key: string, values?: Record<string, string | number>) => string;

const NAMESPACES = {
  report: "Report",
  readjustment: "Readjustment",
  reasons: "DiscardReasons",
  method: "PublicMethod",
  sheet: "Sheet",
  charts: "Charts",
} as const;

/** The words of the export, in one language: its own, and those of the pages its figures come from. */
export type ReportWords = Record<keyof typeof NAMESPACES, Translate>;

export async function loadReportWords(translate: (namespace: string) => Promise<Translate>): Promise<ReportWords> {
  const entries = await Promise.all(
    Object.entries(NAMESPACES).map(async ([key, namespace]) => [key, await translate(namespace)] as const),
  );
  return Object.fromEntries(entries) as ReportWords;
}
