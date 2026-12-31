import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { requireUser } from "@/auth/session";
import { SPACED_AFTER_FAILURES } from "@/collect/backoff";
import { getDb } from "@/db/client";
import { listEvidenceIssues } from "@/decision/queries";
import { DISPLAY_TIME_ZONE } from "@/i18n/config";
import { errorPreview, formatDate, formatDateTime, localized } from "@/inbox/format";
import { listPacks, listSourceHealth, type SourceHealth } from "@/inbox/queries";
import { RunStrips } from "@/components/charts/run-strips";
import { pageFrame, pageTitle } from "@/components/ui";
import { listRecentRuns, type RecentRun } from "@/sources/collection-runs";
import { DOWN_AFTER_DAYS, givesNothingNew, SILENT_AFTER_DAYS } from "@/sources/health";
import { COLLECTION_LATE_AFTER_HOURS, getLastCollectionAt, isCollectionLate } from "@/sources/last-collection";
import { filterSamplePath } from "@/filter-sample/paths";
import { reportPath } from "@/report/paths";
import { readjustmentPath } from "@/sources/readjustment";

// Cells are left-aligned, except the numbers column, which adds its own alignment.
const cellBase = "border-b border-line px-3 py-2.5 align-top first:pl-0";
const cell = `${cellBase} text-left`;
const numCell = `${cellBase} text-right tabular-nums`;
const headBase = "border-b-2 border-ink px-3 py-2.5 align-top text-[0.8125rem] font-bold whitespace-nowrap text-muted first:pl-0";
const headCell = `${headBase} text-left`;
const numHeadCell = `${headBase} text-right`;
const status = "inline-flex items-center gap-1.5 whitespace-nowrap before:size-[0.5625rem] before:rounded-full before:bg-current";

// Lines under a status or a date, in the same cell.
const note = "mt-0.5 mb-0 text-sm text-muted";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Sources" });
  return { title: t("title") };
}

export default async function SourcesPage({ params }: Props) {
  const { locale } = await params;
  // Read the session before touching the database: the page is rendered at request time only.
  await requireUser(locale);
  const t = await getTranslations({ locale, namespace: "Sources" });
  const readjustment = await getTranslations({ locale, namespace: "Readjustment" });
  const report = await getTranslations({ locale, namespace: "Report" });
  const db = getDb();

  const lastCollectionAt = await getLastCollectionAt(db);
  const now = new Date();
  const collectionLate = isCollectionLate(lastCollectionAt, now);
  const runs = await listRecentRuns(db);
  const packs = await listPacks(db);
  const sections = await Promise.all(
    packs.map(async (pack) => ({ pack, sources: await listSourceHealth(db, pack.id, now) })),
  );
  const anyFlagged = sections.some(({ sources }) => sources.some(({ state }) => state.kind === "down" || state.kind === "silent"));

  const packNames = new Map(packs.map((pack) => [pack.id, localized(pack.config.name, locale)]));
  const evidenceIssues = await listEvidenceIssues(db, packs);

  return (
    <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
      <h1 className={pageTitle}>{t("title")}</h1>
      <p className="mt-3 mb-0 text-muted">
        {lastCollectionAt ? t("lastCollection", { date: formatDateTime(lastCollectionAt, locale) }) : t("noCollection")}
      </p>
      <p className="mt-3 mb-0">
        <Link href={readjustmentPath(locale)}>{readjustment("link")}</Link>
      </p>
      <p className="mt-2 mb-0">
        <Link href={filterSamplePath(locale)}>{readjustment("sampleLink")}</Link>
      </p>
      <p className="mt-2 mb-0">
        <Link href={reportPath(locale)}>{report("link")}</Link>
      </p>
      {collectionLate ? (
        <p role="status" className="mt-6 mb-0 border-l-4 border-error bg-surface px-3.5 py-2.5">
          {t("collectionLate")}
        </p>
      ) : null}
      {evidenceIssues.map(({ packId, issues }) => (
        <aside
          key={packId}
          aria-labelledby={`evidence-${packId}`}
          data-evidence-issues={packId}
          className="mt-6 border-l-4 border-error bg-surface px-3.5 py-2.5"
        >
          <h2 id={`evidence-${packId}`} className="m-0 font-sans text-base font-bold tracking-normal">
            {t("evidenceIssues", { count: issues.length, pack: packNames.get(packId) ?? packId })}
          </h2>
          <ul className="mt-1.5 mb-1.5 list-disc pl-5">
            {issues.map((issue) => (
              <li key={issue.link} className="wrap-anywhere">
                <code className="text-[0.9em]">{issue.link}</code>
                <span className="block text-sm">{t(`evidenceReasons.${issue.reason}`)}</span>
              </li>
            ))}
          </ul>
          <p className="m-0 text-[0.9375rem]">{t("evidenceHelp")}</p>
        </aside>
      ))}
      {runs.length > 0 ? <CollectionRuns runs={runs} locale={locale} /> : null}
      {anyFlagged ? (
        <p className="mt-6 mb-0 max-w-measure text-[0.9375rem] text-muted">
          {t("legend", { down: DOWN_AFTER_DAYS, silent: SILENT_AFTER_DAYS, failures: SPACED_AFTER_FAILURES })}
        </p>
      ) : null}
      {sections.length === 0 ? <p>{t("noPacks")}</p> : null}
      {sections.map(({ pack, sources }) => (
        <section key={pack.id} className="mt-10 first-of-type:mt-0">
          <h2 className="mt-7 mb-3 text-[1.875rem]">{localized(pack.config.name, locale)}</h2>
          <Summary sources={sources} />
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[0.9375rem]">
              <thead>
                <tr>
                  <th scope="col" className={headCell}>{t("name")}</th>
                  <th scope="col" className={headCell}>{t("status")}</th>
                  <th scope="col" className={headCell}>{t("lastItem")}</th>
                  <th scope="col" className={headCell}>{t("lastRun")}</th>
                  <th scope="col" className={numHeadCell}>
                    {t("newItems")}
                  </th>
                  <th scope="col" className={headCell}>{t("owner")}</th>
                </tr>
              </thead>
              <tbody>
                {sources.map((source) => (
                  <tr key={source.id} data-state={source.state.kind}>
                    <th scope="row" className={`${cell} font-bold`}>{source.manual ? t("manual") : source.name}</th>
                    <td className={`${cell} min-w-48 wrap-anywhere`}>
                      <Status source={source} locale={locale} />
                    </td>
                    <td className={cell}>
                      <span className="whitespace-nowrap">
                        {source.lastNewDay ? formatDate(new Date(`${source.lastNewDay}T12:00:00Z`), locale) : t("never")}
                      </span>
                      {source.state.kind !== "silent" && givesNothingNew(source) ? (
                        <p className={note}>{t("nothingNew")}</p>
                      ) : null}
                    </td>
                    {/* The source of the items added by hand belongs to nobody and is never run. */}
                    <td className={`${cell} whitespace-nowrap`}>
                      {source.lastRunAt ? formatDateTime(source.lastRunAt, locale) : source.manual ? "–" : t("never")}
                    </td>
                    <td className={numCell}>{source.newCount}</td>
                    <td className={cell}>{source.owner || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </main>
  );
}

/** The figures of the last collections, side by side: the rest of the page only tells how the last attempts went. */
async function CollectionRuns({ runs, locale }: { runs: RecentRun[]; locale: string }) {
  const t = await getTranslations("CollectionRuns");
  const day = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: DISPLAY_TIME_ZONE });
  const hours = COLLECTION_LATE_AFTER_HOURS;
  const textOf = (run: RecentRun) => {
    const date = formatDateTime(run.startedAt, locale);
    const text = run.finished ? t("run", { date, failed: run.failed, ok: run.ok, added: run.added }) : t("unfinished", { date });
    return run.afterBreak ? t("afterBreak", { run: text, hours }) : text;
  };
  return (
    <section data-chart="collection-runs" aria-labelledby="collection-runs" className="mt-8">
      <h2 id="collection-runs" className="mt-0 mb-2 text-2xl">
        {t("title", { count: runs.length })}
      </h2>
      <p className="mt-0 mb-4 max-w-measure text-[0.9375rem] text-muted">{t("intro", { count: runs.length })}</p>
      <RunStrips
        title={t("chart")}
        labels={{ failed: t("failed"), ok: t("ok"), added: t("added") }}
        runs={runs.map((run) => ({ ...run, date: day.format(run.startedAt), text: textOf(run) }))}
      />
      {runs.some((run) => run.afterBreak) ? <p className="mt-2 mb-0 max-w-measure text-sm text-muted">{t("breakNote", { hours })}</p> : null}
    </section>
  );
}

/** How many sources of the pack are read, then how many need a look, so the count is known without reading the table. */
async function Summary({ sources }: { sources: SourceHealth[] }) {
  const t = await getTranslations("Sources");
  const read = sources.filter((source) => !source.removed && !source.manual);
  const count = (kind: SourceHealth["state"]["kind"]) => read.filter((source) => source.state.kind === kind).length;
  const [down, silent, failing, postponed] = [count("down"), count("silent"), count("failing"), count("postponed")];
  return (
    <p className="mt-0 mb-3" data-summary>
      {[
        t("summary", { count: read.length }),
        down > 0 ? t("summaryDown", { count: down }) : "",
        silent > 0 ? t("summarySilent", { count: silent }) : "",
        failing > 0 ? t("summaryFailing", { count: failing }) : "",
        postponed > 0 ? t("summaryPostponed", { count: postponed }) : "",
      ]
        .filter(Boolean)
        .join(" · ")}
    </p>
  );
}

/** The state of a source in a word (a removed one is not read any more, so it has no other), then since when, how many attempts failed in a row and the last error. */
async function Status({ source, locale }: { source: SourceHealth; locale: string }) {
  const t = await getTranslations("Sources");
  const { state } = source;
  if (source.removed) {
    return <span className={`${status} text-muted`}>{t("removed")}</span>;
  }
  if (state.kind === "unread") {
    return "–";
  }
  if (state.kind === "ok") {
    return <span className={`${status} text-ok`}>{t("statusOk")}</span>;
  }
  if (state.kind === "postponed") {
    return (
      <>
        <span className={`${status} font-bold text-muted`}>{t("statusPostponed")}</span>
        {source.retryAt ? <p className={note}>{t("postponedUntil", { date: formatDateTime(source.retryAt, locale) })}</p> : null}
        {source.lastError ? <p className={note}>{source.lastError}</p> : null}
      </>
    );
  }
  const label = { down: t("statusDown"), silent: t("statusSilent"), failing: t("statusError") }[state.kind];
  const details = [
    state.kind === "down" ? t(state.never ? "neverRead" : "downFor", { days: state.days }) : "",
    state.kind === "silent" ? t(state.never ? "neverGave" : "silentFor", { days: state.days }) : "",
    source.failures > 0 ? t("failures", { count: source.failures }) : "",
  ].filter(Boolean);
  return (
    <>
      <span className={`${status} font-bold ${state.kind === "silent" ? "text-fmt-market" : "text-error"}`}>{label}</span>
      {details.length > 0 ? <p className={note}>{details.join(" · ")}</p> : null}
      {source.lastError ? (
        <div className={note}>
          <ErrorText error={source.lastError} />
        </div>
      ) : null}
    </>
  );
}

/** A short first line; a longer error keeps its full text behind the native disclosure marker. Both are plain text. */
function ErrorText({ error }: { error: string }) {
  const { preview, truncated } = errorPreview(error);
  if (!truncated) {
    return preview;
  }
  return (
    <details>
      <summary className="cursor-pointer">
        <span className="line-clamp-2 align-top">{preview}</span>
      </summary>
      <p className="mt-2 mb-0 whitespace-pre-wrap">{error}</p>
    </details>
  );
}
