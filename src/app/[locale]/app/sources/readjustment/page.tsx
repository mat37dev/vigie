import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { requireUser } from "@/auth/session";
import { RateBars } from "@/components/charts/rate-bars";
import { button, pageFrame, pageTitle, tab, toggleDivider, toggleGroup, toggleLink } from "@/components/ui";
import { getDb } from "@/db/client";
import { localized } from "@/inbox/format";
import { UNSORTED_RETENTION_DAYS } from "@/collect/tidy";
import { SAMPLE_SIZE } from "@/filter-sample/queries";
import { filterSamplePath } from "@/filter-sample/paths";
import { firstValue, pickPack } from "@/inbox/params";
import { listOwnedPackIds, listPacks } from "@/inbox/queries";
import { DISCARD_REASONS } from "@/inbox/reasons";
import { formatRate } from "@/public/method";
import { keepRateChart } from "@/sources/keep-rate";
import {
  defaultDirection,
  LOW_YIELD_MAX_RATE,
  LOW_YIELD_MIN_COLLECTED,
  listReadjustment,
  parseDirection,
  parseSort,
  parseWindow,
  READJUSTMENT_WINDOWS,
  type ReadjustmentSort,
  readjustmentCsvPath,
  readjustmentPath,
  sortReadjustment,
} from "@/sources/readjustment";
import { formatScore } from "@/sources/sheets";
import { listTermReadjustment, TERM_MIN_SORTED } from "@/sources/terms";

// Same table look as the source health page, tighter on phones so the rate stays in view.
const cellLook = "border-b border-line px-2 py-2.5 align-top first:pl-0";
const cellBase = `${cellLook} sm:px-3`;
const cell = `${cellBase} text-left`;
const numCell = `${cellBase} text-right tabular-nums`;
const headLook = "border-b-2 border-ink px-2 py-2.5 align-bottom text-[0.8125rem] font-bold text-muted first:pl-0";
const headBase = `${headLook} sm:px-3 sm:whitespace-nowrap`;
// The table of the counts has eleven columns: its headers wrap and its cells stay tight, so it fits on a computer.
const countCell = `${cellLook} text-right tabular-nums`;
/** Under a figure, the number of items or sheets it is worked out from. */
const standsOn = "block text-[0.8125rem] whitespace-nowrap text-muted";
const tableTitle = "mt-10 mb-1 text-[1.625rem]";
const chartTitle = "mt-6 mb-1 text-[1.625rem]";
const label = "inline-block rounded px-1.5 py-px text-[0.8125rem] whitespace-nowrap";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Pick<Props, "params">): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Readjustment" });
  return { title: t("title") };
}

/**
 * The readjustment page of a pack, over the last 30 or 90 days: a chart of the retention rate of each source, then a
 * table with, per source, what was collected, set aside, discarded, kept and expired, the rate, and the grades of the
 * sheets of the kept items. The lowest rates come first in both, so the sources to replace are on top.
 * Two tables follow over the same window: why items were discarded, per source, and the retention rate of each term.
 */
export default async function ReadjustmentPage({ params, searchParams }: Props) {
  const { locale } = await params;
  const query = await searchParams;
  // Read the session before touching the database: the page is rendered at request time only.
  const user = await requireUser(locale);
  const t = await getTranslations({ locale, namespace: "Readjustment" });
  const db = getDb();

  const packs = await listPacks(db);
  const requested = firstValue(query.pack);
  const requestedKnown = packs.some((candidate) => candidate.id === requested);
  const owned = requestedKnown ? new Set<string>() : await listOwnedPackIds(db, user.handle);
  const pack = pickPack(packs, requested, owned);

  if (!pack) {
    return (
      <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
        <h1 className={pageTitle}>{t("title")}</h1>
        <p>{t("noPacks")}</p>
      </main>
    );
  }

  const days = parseWindow(firstValue(query.window));
  const sort = parseSort(firstValue(query.sort));
  const dir = parseDirection(firstValue(query.dir), sort);
  const nameOf = (row: { manual: boolean; name: string }) => (row.manual ? t("manual") : row.name);
  const now = new Date();
  const [sourceRows, terms] = await Promise.all([
    listReadjustment(db, pack.id, { days, now }),
    listTermReadjustment(db, pack, { days, now }),
  ]);
  const rows = sortReadjustment(sourceRows, sort, dir, nameOf);
  const discardedRows = rows.filter((row) => row.discarded > 0).sort((a, b) => b.discarded - a.discarded);
  const reasonWord = await getTranslations({ locale, namespace: "DiscardReasons" });
  const packName = localized(pack.config.name, locale);
  const view = { pack: pack.id, window: days, sort, dir };
  const chart = keepRateChart(rows);
  /** What sets a source apart, under its name in the chart and in the table. */
  const marks = (row: (typeof rows)[number]) =>
    row.lowYield || row.removedAt ? (
      <span className="mt-1 flex flex-wrap gap-1.5 font-normal">
        {row.lowYield ? <span className={`${label} border border-error font-bold text-error`}>{t("lowYield")}</span> : null}
        {row.removedAt ? <span className={`${label} bg-chip text-ink`}>{t("removed")}</span> : null}
      </span>
    ) : null;

  const columns: Array<{ key: ReadjustmentSort; name: string; numeric: boolean }> = [
    { key: "source", name: t("source"), numeric: false },
    { key: "collected", name: t("collected"), numeric: true },
    { key: "filtered", name: t("filtered"), numeric: true },
    { key: "missed", name: t("missed"), numeric: true },
    { key: "shared", name: t("shared"), numeric: true },
    { key: "discarded", name: t("discarded"), numeric: true },
    { key: "retained", name: t("retained"), numeric: true },
    { key: "expired", name: t("expired"), numeric: true },
    { key: "rate", name: t("rate"), numeric: true },
    { key: "score", name: t("score"), numeric: true },
    { key: "impact", name: t("highImpact"), numeric: true },
  ];

  return (
    <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
      <h1 className={pageTitle}>{t("title")}</h1>
      <p className="mt-3 mb-3 max-w-measure text-muted">{t("intro")}</p>
      <p className="mt-0 mb-6">
        <Link href={filterSamplePath(locale, pack.id)}>{t("sampleLink")}</Link>
      </p>

      <nav className="mb-4 flex flex-wrap gap-x-7 border-b border-line" aria-label={t("packs")}>
        {packs.map((candidate) => (
          <Link
            key={candidate.id}
            href={readjustmentPath(locale, { ...view, pack: candidate.id })}
            aria-current={candidate.id === pack.id ? "page" : undefined}
            className={tab}
          >
            {localized(candidate.config.name, locale)}
          </Link>
        ))}
      </nav>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span id="readjustment-window" className="text-sm font-bold">
            {t("window")}
          </span>
          <nav className={toggleGroup} aria-labelledby="readjustment-window">
            {READJUSTMENT_WINDOWS.map((option, index) => (
              <Link
                key={option}
                href={readjustmentPath(locale, { ...view, window: option })}
                aria-current={option === days ? "true" : undefined}
                className={index === 0 ? toggleLink : `${toggleLink} ${toggleDivider}`}
              >
                {t("windowDays", { days: option })}
              </Link>
            ))}
          </nav>
        </div>
        {rows.length > 0 ? (
          // A plain link: the file downloads with the session cookie, like any page of the private area.
          <a href={readjustmentCsvPath(locale, view)} download className={button}>
            {t("download")}
          </a>
        ) : null}
      </div>

      {rows.length > 0 ? (
        <>
          <section data-chart="keep-rate" aria-labelledby="readjustment-chart">
            <h2 id="readjustment-chart" className={chartTitle}>
              {t("chartTitle")}
            </h2>
            {chart.bars.length === 0 ? (
              <p>{t("chartEmpty")}</p>
            ) : (
              <>
                <p className="mt-0 mb-4 max-w-measure text-muted">{t("chartIntro")}</p>
                <RateBars
                  title={t("chartLabel", { name: packName, days })}
                  threshold={LOW_YIELD_MAX_RATE}
                  thresholdLabel={t("chartThreshold", { rate: formatRate(LOW_YIELD_MAX_RATE, locale), min: LOW_YIELD_MIN_COLLECTED })}
                  bars={chart.bars.map(({ row, rate, sorted }) => {
                    const value = formatRate(rate, locale);
                    const text = t("chartValue", { name: nameOf(row), rate: value, retained: row.retained, count: sorted });
                    const said = [text, row.lowYield && t("lowYield"), row.removedAt && t("removed")].filter(Boolean).join(" · ");
                    return {
                      id: row.id,
                      label: nameOf(row),
                      rate,
                      value,
                      count: t("chartCount", { retained: row.retained, count: sorted }),
                      text: said,
                      mark: marks(row),
                    };
                  })}
                />
                {chart.undecided.length > 0 ? (
                  <p data-undecided className="mt-3 mb-0 max-w-measure text-sm text-muted">
                    {t("chartUndecided", {
                      count: chart.undecided.length,
                      names: new Intl.ListFormat(locale, { type: "unit" }).format(chart.undecided.map(nameOf)),
                    })}
                  </p>
                ) : null}
              </>
            )}
          </section>
          <h2 className={tableTitle}>{t("tableTitle")}</h2>
          <p className="mt-0 mb-3 max-w-measure text-muted">{t("tableIntro")}</p>
        </>
      ) : null}

      {rows.length === 0 ? (
        <p>{t("noSources")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[0.9375rem]">
            <caption className="sr-only">{t("caption", { name: packName, days })}</caption>
            <thead>
              <tr>
                {columns.map((column) => {
                  const current = column.key === sort;
                  const next = current ? (dir === "asc" ? "desc" : "asc") : defaultDirection(column.key);
                  return (
                    <th
                      key={column.key}
                      scope="col"
                      aria-sort={current ? (dir === "asc" ? "ascending" : "descending") : undefined}
                      className={`${headLook} ${column.numeric ? "text-right" : "text-left"}`}
                    >
                      <Link
                        href={readjustmentPath(locale, { ...view, sort: column.key, dir: next })}
                        className={`text-inherit hover:text-ink ${current ? "text-ink underline" : "no-underline"}`}
                      >
                        {column.name}
                        {current ? <span aria-hidden="true">{dir === "asc" ? " ↑" : " ↓"}</span> : null}
                      </Link>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} data-low-yield={row.lowYield ? "true" : undefined}>
                  <th scope="row" className={`${cellLook} min-w-32 text-left font-bold wrap-anywhere sm:min-w-44`}>
                    <span className={row.removedAt ? "text-muted" : undefined}>{nameOf(row)}</span>
                    {marks(row)}
                  </th>
                  <td className={countCell}>{row.collected}</td>
                  <td className={countCell}>{row.filtered}</td>
                  <td className={countCell}>{row.missed}</td>
                  <td className={countCell}>{row.shared}</td>
                  <td className={countCell}>{row.discarded}</td>
                  <td className={countCell}>{row.retained}</td>
                  <td className={countCell}>{row.expired}</td>
                  <td className={`${countCell} ${row.lowYield ? "font-bold text-error" : ""}`}>{formatRate(row.rate, locale)}</td>
                  <td className={countCell}>
                    {formatScore(row.score, locale)}
                    {row.score === null ? null : <span className={standsOn}>{t("scoreCount", { count: row.sheets })}</span>}
                  </td>
                  <td className={countCell}>
                    {formatRate(row.highImpactRate, locale)}
                    {row.highImpactRate === null ? null : (
                      <span className={standsOn}>{t("highImpactCount", { high: row.highImpact, count: row.sheets })}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <section aria-labelledby="readjustment-reasons">
        <h2 id="readjustment-reasons" className={tableTitle}>
          {t("reasonsTitle")}
        </h2>
        <p className="mt-0 mb-3 max-w-measure text-muted">{t("reasonsIntro")}</p>
        {discardedRows.length === 0 ? (
          <p>{t("noDiscards")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table data-discard-split className="w-full border-collapse text-[0.9375rem]">
              <caption className="sr-only">{t("reasonsCaption", { name: packName, days })}</caption>
              <thead>
                <tr>
                  <th scope="col" className={`${headBase} text-left`}>
                    {t("source")}
                  </th>
                  <th scope="col" className={`${headBase} text-right`}>
                    {t("discarded")}
                  </th>
                  {DISCARD_REASONS.map((reason) => (
                    <th key={reason} scope="col" className={`${headBase} text-right`}>
                      {reasonWord(reason)}
                    </th>
                  ))}
                  <th scope="col" className={`${headBase} text-right`}>
                    {t("noReason")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {discardedRows.map((row) => (
                  <tr key={row.id}>
                    <th scope="row" className={`${cell} min-w-32 font-bold wrap-anywhere sm:min-w-44`}>
                      {nameOf(row)}
                    </th>
                    <td className={numCell}>{row.discarded}</td>
                    {DISCARD_REASONS.map((reason) => (
                      <td key={reason} className={numCell}>
                        {row.reasons[reason]}
                      </td>
                    ))}
                    <td className={numCell}>{row.reasons.none}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby="readjustment-terms">
        <h2 id="readjustment-terms" className={tableTitle}>
          {t("termsTitle")}
        </h2>
        <p className="mt-0 mb-3 max-w-measure text-muted">{t("termsIntro")}</p>
        <div className="overflow-x-auto">
          <table data-term-rates className="w-full border-collapse text-[0.9375rem]">
            <caption className="sr-only">{t("termsCaption", { name: packName, days })}</caption>
            <thead>
              <tr>
                <th scope="col" className={`${headBase} text-left`}>
                  {t("term")}
                </th>
                {[t("discarded"), t("retained"), t("rate")].map((name) => (
                  <th key={name} scope="col" className={`${headBase} text-right`}>
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {terms.rows.map((row) => (
                <tr key={row.term}>
                  <th scope="row" className={`${cell} font-bold wrap-anywhere`}>
                    {row.term}
                    {row.fewItems || row.removed ? (
                      <span className="mt-1 flex flex-wrap gap-1.5 font-normal">
                        {row.fewItems ? <span className={`${label} bg-chip text-ink`}>{t("fewItems")}</span> : null}
                        {row.removed ? <span className={`${label} bg-chip text-ink`}>{t("termRemoved")}</span> : null}
                      </span>
                    ) : null}
                  </th>
                  <td className={numCell}>{row.discarded}</td>
                  <td className={numCell}>{row.retained}</td>
                  <td className={numCell}>
                    {formatRate(row.rate, locale)}
                    {row.rate === null ? null : (
                      <span className={standsOn}>{t("termRate", { count: row.retained + row.discarded })}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {terms.unrecorded > 0 || terms.ungated > 0 ? (
          <ul data-terms-outside className="mt-3 mb-0 flex max-w-measure list-none flex-col gap-1.5 p-0 text-[0.9375rem]">
            {terms.unrecorded > 0 ? <li>{t("termsUnrecorded", { count: terms.unrecorded })}</li> : null}
            {terms.ungated > 0 ? <li>{t("termsUngated", { count: terms.ungated })}</li> : null}
          </ul>
        ) : null}
      </section>

      <section className="mt-10 max-w-measure text-[0.9375rem]">
        <h2 className="mt-0 mb-2 text-xl text-muted">{t("definitions")}</h2>
        <ul className="m-0 flex list-disc flex-col gap-1.5 pl-5">
          <li>{t("defWindow", { days })}</li>
          <li>{t("defCollected")}</li>
          <li>{t("defFiltered")}</li>
          <li>{t("defMissed", { size: SAMPLE_SIZE })}</li>
          <li>{t("defShared")}</li>
          <li>{t("defDecisions")}</li>
          <li>{t("defExpired", { days: UNSORTED_RETENTION_DAYS })}</li>
          <li>{t("defRate")}</li>
          <li>{t("defScore")}</li>
          <li>{t("defHighImpact")}</li>
          <li>{t("defLowYield", { min: LOW_YIELD_MIN_COLLECTED, rate: formatRate(LOW_YIELD_MAX_RATE, locale) })}</li>
          <li>{t("defRemoved")}</li>
          <li>{t("defReasons")}</li>
          <li>{t("defTerms")}</li>
          <li>{t("defFewItems", { min: TERM_MIN_SORTED })}</li>
        </ul>
      </section>
    </main>
  );
}
