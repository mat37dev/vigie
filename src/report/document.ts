import { formatDate, localized } from "@/inbox/format";
import { safeHttpUrl } from "@/inbox/params";
import { DISCARD_REASONS } from "@/inbox/reasons";
import { FILTERED_RETENTION_DAYS } from "@/collect/tidy";
import { formatDay, formatRate, readjustmentEntries } from "@/public/method";
import { publicDecisionPath, publicMethodPath } from "@/public/params";
import { CRITERIA } from "@/sheets/fields";
import type { ReadjustmentRow } from "@/sources/readjustment";
import type { KeptItem, Report } from "./queries";
import type { ReportWords } from "./words";

/*
 * The report as a document made of a few plain blocks, which the Markdown file and the preview of the page both
 * write: what is copied from one is what the other holds.
 */

/** A piece of text: a link when it has an address, in the language `lang` when it is not that of the document. */
export type TextPart = { text: string; href?: string; strong?: boolean; lang?: string };
export type Cell = string | number | TextPart;
export type Column = { name: string; numeric?: boolean };

export type ReportBlock =
  | { kind: "heading"; level: 1 | 2 | 3; text: string }
  | { kind: "paragraph"; parts: Array<string | TextPart> }
  | { kind: "list"; items: Array<Array<string | TextPart>> }
  | { kind: "table"; columns: Column[]; rows: Cell[][] };

type Options = { locale: string; origin: string; words: ReportWords };

const heading = (level: 1 | 2 | 3, text: string): ReportBlock => ({ kind: "heading", level, text });
const paragraph = (...parts: Array<string | TextPart>): ReportBlock => ({ kind: "paragraph", parts });

/** The name of each axis; an axis that left the pack keeps its id. */
export function axisNames({ pack }: Pick<Report, "pack">, locale: string): (axis: string) => string {
  const names = new Map(pack.config.axes.map((axis) => [axis.id, localized(axis.name, locale)]));
  return (axis) => names.get(axis) ?? axis;
}

/** The reasons of the discards of all the sources, added up; `none` for those that were given none. */
function totalReasons(sources: readonly ReadjustmentRow[]) {
  return ([...DISCARD_REASONS, "none"] as const).map((reason) => ({
    reason,
    count: sources.reduce((total, source) => total + source.reasons[reason], 0),
  }));
}

export function reportDocument(report: Report, options: Options): ReportBlock[] {
  return [
    ...opening(report, options),
    ...figures(report, options),
    ...sourceTable(report, options),
    ...keptItems(report, options),
    ...readjustments(report, options),
    ...discards(report, options),
    ...terms(report, options),
  ];
}

function opening({ pack, period, now }: Report, { locale, origin, words: { report: t } }: Options): ReportBlock[] {
  const question = pack.config.question;
  return [
    heading(1, t("docTitle", { name: localized(pack.config.name, locale) })),
    ...(question ? [paragraph(t("docQuestion", { question: localized(question, locale) }))] : []),
    paragraph(
      t("docPeriod", {
        from: formatDay(period.from, locale),
        to: formatDay(period.to, locale),
        date: formatDate(now, locale),
      }),
    ),
    paragraph(
      t("docPages"),
      { text: t("docMethod"), href: `${origin}${publicMethodPath(locale, pack.id)}` },
      ...(pack.config.decision
        ? [", ", { text: t("docDecision"), href: `${origin}${publicDecisionPath(locale, pack.id)}` }]
        : []),
    ),
  ];
}

function figures(report: Report, { locale, words: { report: t, charts } }: Options): ReportBlock[] {
  const { funnel, byAxis, purged } = report.stats;
  const nameOf = axisNames(report, locale);
  const count = { name: t("items"), numeric: true };
  return [
    heading(2, charts("funnelTitle")),
    paragraph(t("funnelNote")),
    ...(purged ? [paragraph(t("purgedNote", { days: FILTERED_RETENTION_DAYS }))] : []),
    {
      kind: "table",
      columns: [{ name: t("step") }, count],
      rows: [
        [charts("funnelCollected"), funnel.collected],
        [charts("funnelPassed"), funnel.passed],
        [charts("funnelSorted"), funnel.sorted],
        [charts("funnelKept"), funnel.kept],
      ],
    },
    heading(2, t("axesTitle")),
    paragraph(t("axesNote")),
    { kind: "table", columns: [{ name: t("axis") }, count], rows: byAxis.map((row) => [nameOf(row.axis), row.count]) },
  ];
}

function sourceTable({ sources }: Report, { locale, words }: Options): ReportBlock[] {
  const { report: t, readjustment, method, sheet } = words;
  const nameOf = (row: ReadjustmentRow) => {
    const marks = [
      ...(row.lowYield ? [readjustment("lowYield")] : []),
      ...(row.removedAt ? [method("removedOn", { date: formatDate(row.removedAt, locale) })] : []),
    ];
    const name = row.manual ? readjustment("manual") : row.name;
    return marks.length > 0 ? `${name} (${marks.join(", ")})` : name;
  };
  return [
    heading(2, t("sourcesTitle")),
    paragraph(t("sourcesNote")),
    {
      kind: "table",
      columns: [
        { name: t("source") },
        { name: t("category") },
        { name: t("lang") },
        { name: t("method") },
        { name: t("collected"), numeric: true },
        { name: t("discarded"), numeric: true },
        { name: t("retained"), numeric: true },
        { name: t("rate"), numeric: true },
      ],
      rows: sources.map((row) => [
        nameOf(row),
        method(`categories.${row.category}`),
        // Each link added by hand has its own language, and nobody pushes or pulls it.
        row.manual ? "—" : sheet(`langs.${row.lang}`),
        row.manual ? "—" : method(`methods.${row.method}`),
        row.collected,
        row.discarded,
        row.retained,
        formatRate(row.rate, locale),
      ]),
    },
  ];
}

function keptItems(report: Report, { locale, words }: Options): ReportBlock[] {
  const { report: t, sheet } = words;
  const { kept } = report;
  if (kept.length === 0) {
    return [heading(2, t("keptTitle")), paragraph(t("keptNone"))];
  }
  const nameOf = axisNames(report, locale);
  const link = (item: KeptItem): TextPart => ({ text: item.title, href: safeHttpUrl(item.url) ?? undefined });
  const score = (item: KeptItem) => `${item.score}/${CRITERIA.length}`;
  const sheets = kept.flatMap((item, index): ReportBlock[] => [
    ...(item.axis === kept[index - 1]?.axis ? [] : [heading(3, nameOf(item.axis))]),
    paragraph({ ...link(item), strong: true }),
    paragraph(
      [
        item.sourceName,
        formatDate(item.date, locale),
        t("sheetImpact", { impact: sheet(`impacts.${item.impact}`) }),
        t("sheetScore", { score: score(item) }),
        item.authorName === null ? t("sheetUnknown") : t("sheetBy", { name: item.authorName }),
      ].join(" · "),
    ),
    paragraph(t("sheetSummary", { lang: item.summaryLang }), {
      text: item.summary,
      lang: item.summaryLang,
    }),
    paragraph(t("sheetImpactNote"), { text: item.impactNote, lang: item.summaryLang }),
  ]);
  return [
    heading(2, t("keptTitle")),
    paragraph(t("keptNote", { count: kept.length })),
    {
      kind: "table",
      columns: [
        { name: t("itemTitle") },
        { name: t("source") },
        { name: t("sourceLang") },
        { name: t("date") },
        { name: t("axis") },
        { name: t("impact") },
        { name: t("score"), numeric: true },
      ],
      rows: kept.map((item) => [
        link(item),
        item.sourceName,
        sheet(`langs.${item.sourceLang}`),
        formatDate(item.date, locale),
        nameOf(item.axis),
        sheet(`impacts.${item.impact}`),
        score(item),
      ]),
    },
    heading(2, t("sheetsTitle")),
    ...sheets,
  ];
}

function readjustments({ log }: Report, { locale, words: { report: t, method } }: Options): ReportBlock[] {
  if (log.length === 0) {
    return [heading(2, method("readjustments")), paragraph(t("logNone"))];
  }
  return [
    heading(2, method("readjustments")),
    ...readjustmentEntries(log, locale, method).flatMap((entry): ReportBlock[] => [
      heading(3, entry.dateLabel),
      {
        kind: "list",
        items: [
          ...entry.notes.map((note) => [`${note.summary} (`, { text: note.linkText, href: note.href }, ")"]),
          ...entry.changes.map((change) => [
            t("logChange", {
              change: change.label,
              sources: change.sources.map(({ name, detail }) => (detail ? `${name} (${detail})` : name)).join(" ; "),
            }),
          ]),
        ],
      },
    ]),
  ];
}

function discards({ sources }: Report, { words: { report: t, reasons, readjustment } }: Options): ReportBlock[] {
  const totals = totalReasons(sources).filter((row) => row.count > 0);
  if (totals.length === 0) {
    return [heading(2, readjustment("reasonsTitle")), paragraph(t("discardsNone"))];
  }
  return [
    heading(2, readjustment("reasonsTitle")),
    {
      kind: "table",
      columns: [{ name: t("reason") }, { name: t("items"), numeric: true }],
      rows: totals.map(({ reason, count }) => [reason === "none" ? readjustment("noReason") : reasons(reason), count]),
    },
  ];
}

/** The terms something was decided on: the CSV has them all. */
function terms({ terms: { rows, unrecorded, ungated } }: Report, { locale, words }: Options): ReportBlock[] {
  const { report: t, readjustment } = words;
  const decided = rows.filter((row) => row.rate !== null);
  if (decided.length === 0) {
    return [];
  }
  return [
    heading(2, readjustment("termsTitle")),
    paragraph(t("termsNote")),
    {
      kind: "table",
      columns: [
        { name: readjustment("term") },
        { name: t("discarded"), numeric: true },
        { name: t("retained"), numeric: true },
        { name: t("rate"), numeric: true },
      ],
      rows: decided.map((row) => [
        row.removed ? `${row.term} (${readjustment("termRemoved")})` : row.term,
        row.discarded,
        row.retained,
        formatRate(row.rate, locale),
      ]),
    },
    ...(unrecorded > 0 ? [paragraph(readjustment("termsUnrecorded", { count: unrecorded }))] : []),
    ...(ungated > 0 ? [paragraph(readjustment("termsUngated", { count: ungated }))] : []),
  ];
}
