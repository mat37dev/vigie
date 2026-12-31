import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { requireUser } from "@/auth/session";
import { CopyReport } from "@/components/copy-report";
import { ReportPreview } from "@/components/report-preview";
import { button, pageFrame, pageTitle, sectionLabel, tab, textInput } from "@/components/ui";
import { getDb } from "@/db/client";
import { localized } from "@/inbox/format";
import { firstValue, pickPack } from "@/inbox/params";
import { listOwnedPackIds, listPacks } from "@/inbox/queries";
import { siteOrigin } from "@/public/metadata";
import { formatDay } from "@/public/method";
import { reportDocument } from "@/report/document";
import { reportMarkdown } from "@/report/markdown";
import { reportFilePath, reportPath } from "@/report/paths";
import { loadReport, readReportPeriod } from "@/report/queries";
import { reportWords } from "@/report/route";

const PREVIEW_ID = "report-preview";
const field = "flex flex-col gap-1 text-sm font-bold";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Pick<Props, "params">): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Report" });
  return { title: t("title") };
}

/**
 * The export for the report: the figures, the kept items with their sheets and the readjustments of a pack over a
 * period, to copy into a document or to download as Markdown or CSV. The period is in the address, like every view.
 */
export default async function ReportPage({ params, searchParams }: Props) {
  const { locale } = await params;
  const query = await searchParams;
  // Read the session before touching the database: the page is rendered at request time only.
  const user = await requireUser(locale);
  const t = await getTranslations({ locale, namespace: "Report" });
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

  const now = new Date();
  const asked = { from: firstValue(query.from), to: firstValue(query.to) };
  const { from, to, start, error } = await readReportPeriod(db, pack.id, asked, now);
  const period = { from, to };
  const blocks = error
    ? null
    : reportDocument(await loadReport(db, pack, { period, now }), {
        locale,
        origin: siteOrigin(),
        words: await reportWords(locale),
      });

  return (
    <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
      <h1 className={pageTitle}>{t("title")}</h1>
      <p className="mt-3 mb-6 max-w-measure text-muted">{t("intro")}</p>

      <nav className="mb-5 flex flex-wrap gap-x-7 border-b border-line" aria-label={t("packs")}>
        {packs.map((candidate) => (
          <Link
            key={candidate.id}
            // Only the days the member chose follow: each pack started on its own day.
            href={reportPath(locale, { ...asked, pack: candidate.id })}
            aria-current={candidate.id === pack.id ? "page" : undefined}
            className={tab}
          >
            {localized(candidate.config.name, locale)}
          </Link>
        ))}
      </nav>

      <form action={reportPath(locale)} className="mb-2 flex flex-wrap items-end gap-3">
        <input type="hidden" name="pack" value={pack.id} />
        {(["from", "to"] as const).map((name) => (
          <label key={name} className={field}>
            {t(name)}
            <input
              // A new period in the address gives a new field: its value is only read when it is created.
              key={period[name]}
              type="date"
              name={name}
              defaultValue={period[name]}
              aria-invalid={error ? "true" : undefined}
              aria-describedby={error ? "report-error" : "report-hint"}
              className={textInput}
            />
          </label>
        ))}
        <button type="submit" className={button}>
          {t("apply")}
        </button>
      </form>
      <p id="report-hint" className="mt-0 mb-6 text-sm text-muted">
        {t("periodHint", { date: formatDay(start, locale) })}
      </p>

      {blocks === null ? (
        <p id="report-error" role="alert" className="font-bold text-error">
          {t(error === "invalid" ? "errorInvalid" : "errorReversed")}
        </p>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <CopyReport
              previewId={PREVIEW_ID}
              markdown={reportMarkdown(blocks)}
              texts={{ copy: t("copy"), copied: t("copied"), failed: t("copyFailed") }}
            />
            {/* Plain links: the files download with the session cookie, like any page of the private area. */}
            <a href={reportFilePath(locale, "markdown", { pack: pack.id, ...period })} download className={button}>
              {t("markdown")}
            </a>
            <a href={reportFilePath(locale, "csv", { pack: pack.id, ...period })} download className={button}>
              {t("csv")}
            </a>
          </div>
          <p className="mt-0 mb-8 max-w-measure text-[0.9375rem]">{t("privateNote")}</p>

          <section aria-labelledby="report-preview-title">
            <h2 id="report-preview-title" className={sectionLabel}>
              {t("preview")}
            </h2>
            <div id={PREVIEW_ID} className="rounded-lg border border-line bg-surface p-6 max-sm:p-4">
              <ReportPreview blocks={blocks} />
            </div>
          </section>
        </>
      )}
    </main>
  );
}
