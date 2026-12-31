import { localized } from "@/inbox/format";
import { DISCARD_REASONS } from "@/inbox/reasons";
import { todayIn } from "@/public/calendar";
import { formatRate, readjustmentEntries } from "@/public/method";
import { csvDocument } from "@/sources/csv";
import { axisNames } from "./document";
import type { Report } from "./queries";
import type { ReportWords } from "./words";

/** The separator Excel expects where the decimal mark is a comma, as in France; the other tools detect it. */
const SEPARATOR = ";";

/** The percentage the pages show, as a plain number a spreadsheet can compute with; empty without a rate. */
function percentage(rate: number | null): number | "" {
  return rate === null ? "" : Number.parseInt(formatRate(rate, "en"), 10);
}

/**
 * The report as a CSV document: one table after the other, each under its name and after an empty line, with every
 * column the pages have. Days are written `YYYY-MM-DD` and rates as whole numbers, so that a spreadsheet reads them.
 */
export function reportCsv(report: Report, { locale, words }: { locale: string; words: ReportWords }): string {
  const { report: t, readjustment, reasons, method, sheet, charts } = words;
  const { pack, period, stats, sources, terms, kept, log } = report;
  const nameOf = axisNames(report, locale);
  const yes = (value: boolean) => (value ? readjustment("yes") : "");
  const reasonKeys = [...DISCARD_REASONS, "none"] as const;
  const { funnel, byAxis } = stats;

  return csvDocument(
    [t("docTitle", { name: localized(pack.config.name, locale) })],
    [
      [t("from"), period.from],
      [t("to"), period.to],
      [],
      [charts("funnelTitle")],
      [t("step"), t("items")],
      [charts("funnelCollected"), funnel.collected],
      [charts("funnelPassed"), funnel.passed],
      [charts("funnelSorted"), funnel.sorted],
      [charts("funnelKept"), funnel.kept],
      [],
      [t("axesTitle")],
      [t("axis"), t("items")],
      ...byAxis.map((row) => [nameOf(row.axis), row.count]),
      [],
      [t("sourcesTitle")],
      [
        t("source"),
        t("category"),
        t("lang"),
        t("method"),
        t("owner"),
        t("collected"),
        readjustment("filtered"),
        readjustment("shared"),
        t("discarded"),
        t("retained"),
        readjustment("expired"),
        t("ratePercent"),
        readjustment("lowYield"),
        t("removedOn"),
        ...reasonKeys.map((reason) =>
          t("discardedFor", { reason: reason === "none" ? readjustment("noReason") : reasons(reason) }),
        ),
      ],
      ...sources.map((row) => [
        row.manual ? readjustment("manual") : row.name,
        method(`categories.${row.category}`),
        row.manual ? "" : sheet(`langs.${row.lang}`),
        row.manual ? "" : method(`methods.${row.method}`),
        row.owner,
        row.collected,
        row.filtered,
        row.shared,
        row.discarded,
        row.retained,
        row.expired,
        percentage(row.rate),
        yes(row.lowYield),
        row.removedAt ? todayIn(row.removedAt) : "",
        ...reasonKeys.map((reason) => row.reasons[reason]),
      ]),
      [],
      [t("keptTitle")],
      [
        t("itemTitle"),
        t("itemLink"),
        t("date"),
        t("keptOn"),
        t("source"),
        t("sourceLang"),
        t("axis"),
        t("impact"),
        t("scoreOutOf"),
        t("summary"),
        t("summaryLang"),
        t("impactNote"),
        t("tags"),
        t("author"),
      ],
      ...kept.map((item) => [
        item.title,
        item.url,
        todayIn(item.date),
        item.decidedAt ? todayIn(item.decidedAt) : "",
        item.sourceName,
        sheet(`langs.${item.sourceLang}`),
        nameOf(item.axis),
        sheet(`impacts.${item.impact}`),
        item.score,
        item.summary,
        sheet(`langs.${item.summaryLang}`),
        item.impactNote,
        item.tags.join(", "),
        item.authorName ?? "",
      ]),
      [],
      [method("readjustments")],
      [t("day"), t("change"), t("changed"), t("detail"), t("itemLink")],
      ...readjustmentEntries(log, locale, method).flatMap((entry) => [
        ...entry.notes.map((note) => [entry.day, t("why"), note.linkText, note.summary, note.href]),
        ...entry.changes.flatMap((change) =>
          change.sources.map((source) => [
            entry.day,
            t(change.kind === "added" ? "sourceAdded" : "sourceRemoved"),
            source.name,
            source.detail ?? "",
            "",
          ]),
        ),
      ]),
      [],
      [readjustment("termsTitle")],
      [readjustment("term"), t("discarded"), t("retained"), t("ratePercent"), readjustment("fewItems"), readjustment("termRemoved")],
      ...terms.rows.map((row) => [
        row.term,
        row.discarded,
        row.retained,
        percentage(row.rate),
        yes(row.fewItems),
        yes(row.removed),
      ]),
      [readjustment("csvUnrecorded"), terms.unrecorded],
      [readjustment("csvUngated"), terms.ungated],
    ],
    SEPARATOR,
  );
}
