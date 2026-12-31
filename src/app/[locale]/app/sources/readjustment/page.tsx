import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { requireUser } from "@/auth/session";
import { button, pageFrame, pageTitle, tab, toggleDivider, toggleGroup, toggleLink } from "@/components/ui";
import { getDb } from "@/db/client";
import { localized } from "@/inbox/format";
import { UNSORTED_RETENTION_DAYS } from "@/collect/tidy";
import { firstValue, pickPack } from "@/inbox/params";
import { listOwnedPackIds, listPacks } from "@/inbox/queries";
import { formatRate } from "@/public/method";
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

// Same table look as the source health page, tighter on phones so the rate stays in view.
const cellBase = "border-b border-line px-2 py-2.5 align-top first:pl-0 sm:px-3";
const cell = `${cellBase} text-left`;
const numCell = `${cellBase} text-right tabular-nums`;
const headBase = "border-b-2 border-ink px-2 py-2.5 align-bottom text-[0.8125rem] font-bold text-muted first:pl-0 sm:px-3 sm:whitespace-nowrap";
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
 * The readjustment table of a pack: per source, over the last 30 or 90 days, what was collected, set aside,
 * discarded, kept and expired, and the retention rate. The lowest rates come first, so the sources to replace are on top.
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
  const rows = sortReadjustment(await listReadjustment(db, pack.id, { days, now: new Date() }), sort, dir, nameOf);
  const view = { pack: pack.id, window: days, sort, dir };

  const columns: Array<{ key: ReadjustmentSort; name: string; numeric: boolean }> = [
    { key: "source", name: t("source"), numeric: false },
    { key: "collected", name: t("collected"), numeric: true },
    { key: "filtered", name: t("filtered"), numeric: true },
    { key: "shared", name: t("shared"), numeric: true },
    { key: "discarded", name: t("discarded"), numeric: true },
    { key: "retained", name: t("retained"), numeric: true },
    { key: "expired", name: t("expired"), numeric: true },
    { key: "rate", name: t("rate"), numeric: true },
  ];

  return (
    <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
      <h1 className={pageTitle}>{t("title")}</h1>
      <p className="mt-3 mb-6 max-w-measure text-muted">{t("intro")}</p>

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

      {rows.length === 0 ? (
        <p>{t("noSources")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[0.9375rem]">
            <caption className="sr-only">{t("caption", { name: localized(pack.config.name, locale), days })}</caption>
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
                      className={`${headBase} ${column.numeric ? "text-right" : "text-left"}`}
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
                  <th scope="row" className={`${cell} min-w-32 font-bold wrap-anywhere sm:min-w-44`}>
                    <span className={row.removedAt ? "text-muted" : undefined}>{nameOf(row)}</span>
                    {row.lowYield || row.removedAt ? (
                      <span className="mt-1 flex flex-wrap gap-1.5 font-normal">
                        {row.lowYield ? (
                          <span className={`${label} border border-error font-bold text-error`}>{t("lowYield")}</span>
                        ) : null}
                        {row.removedAt ? <span className={`${label} bg-chip text-ink`}>{t("removed")}</span> : null}
                      </span>
                    ) : null}
                  </th>
                  <td className={numCell}>{row.collected}</td>
                  <td className={numCell}>{row.filtered}</td>
                  <td className={numCell}>{row.shared}</td>
                  <td className={numCell}>{row.discarded}</td>
                  <td className={numCell}>{row.retained}</td>
                  <td className={numCell}>{row.expired}</td>
                  <td className={`${numCell} ${row.lowYield ? "font-bold text-error" : ""}`}>{formatRate(row.rate, locale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <section className="mt-8 max-w-measure text-[0.9375rem]">
        <h2 className="mt-0 mb-2 text-xl text-muted">{t("definitions")}</h2>
        <ul className="m-0 flex list-disc flex-col gap-1.5 pl-5">
          <li>{t("defWindow", { days })}</li>
          <li>{t("defCollected")}</li>
          <li>{t("defFiltered")}</li>
          <li>{t("defShared")}</li>
          <li>{t("defDecisions")}</li>
          <li>{t("defExpired", { days: UNSORTED_RETENTION_DAYS })}</li>
          <li>{t("defRate")}</li>
          <li>{t("defLowYield", { min: LOW_YIELD_MIN_COLLECTED, rate: formatRate(LOW_YIELD_MAX_RATE, locale) })}</li>
          <li>{t("defRemoved")}</li>
        </ul>
      </section>
    </main>
  );
}
