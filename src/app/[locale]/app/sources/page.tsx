import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { requireUser } from "@/auth/session";
import { getDb } from "@/db/client";
import { errorPreview, formatDateTime, localized } from "@/inbox/format";
import { listPacks, listSourceHealth } from "@/inbox/queries";
import { pageFrame, pageTitle } from "@/components/ui";
import { getLastCollectionAt, isCollectionLate } from "@/sources/last-collection";
import { readjustmentPath } from "@/sources/readjustment";

// Cells are left-aligned, except the numbers column, which adds its own alignment.
const cellBase = "border-b border-line px-3 py-2.5 align-top first:pl-0";
const cell = `${cellBase} text-left`;
const numCell = `${cellBase} text-right tabular-nums`;
const headBase = "border-b-2 border-ink px-3 py-2.5 align-top text-[0.8125rem] font-bold whitespace-nowrap text-muted first:pl-0";
const headCell = `${headBase} text-left`;
const numHeadCell = `${headBase} text-right`;
const status = "inline-flex items-center gap-1.5 whitespace-nowrap before:size-[0.5625rem] before:rounded-full before:bg-current";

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
  const db = getDb();

  const lastCollectionAt = await getLastCollectionAt(db);
  const collectionLate = isCollectionLate(lastCollectionAt, new Date());
  const packs = await listPacks(db);
  const sections = await Promise.all(
    packs.map(async (pack) => ({ pack, sources: await listSourceHealth(db, pack.id) })),
  );

  return (
    <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
      <h1 className={pageTitle}>{t("title")}</h1>
      <p className="mt-3 mb-0 text-muted">
        {lastCollectionAt ? t("lastCollection", { date: formatDateTime(lastCollectionAt, locale) }) : t("noCollection")}
      </p>
      <p className="mt-3 mb-0">
        <Link href={readjustmentPath(locale)}>{readjustment("link")}</Link>
      </p>
      {collectionLate ? (
        <p role="status" className="mt-6 mb-0 border-l-4 border-error bg-surface px-3.5 py-2.5">
          {t("collectionLate")}
        </p>
      ) : null}
      {sections.length === 0 ? <p>{t("noPacks")}</p> : null}
      {sections.map(({ pack, sources }) => (
        <section key={pack.id} className="mt-10 first-of-type:mt-0">
          <h2 className="mt-7 mb-3 text-[1.875rem]">{localized(pack.config.name, locale)}</h2>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[0.9375rem]">
              <thead>
                <tr>
                  <th scope="col" className={headCell}>{t("name")}</th>
                  <th scope="col" className={headCell}>{t("owner")}</th>
                  <th scope="col" className={headCell}>{t("lastRun")}</th>
                  <th scope="col" className={headCell}>{t("status")}</th>
                  <th scope="col" className={headCell}>{t("error")}</th>
                  <th scope="col" className={numHeadCell}>
                    {t("newItems")}
                  </th>
                  <th scope="col" className={headCell}>{t("removed")}</th>
                </tr>
              </thead>
              <tbody>
                {sources.map((source) => (
                  <tr key={source.id}>
                    <th scope="row" className={`${cell} font-bold`}>{source.manual ? t("manual") : source.name}</th>
                    {/* The source of the items added by hand belongs to nobody and is never run. */}
                    <td className={cell}>{source.owner || "—"}</td>
                    <td className={`${cell} whitespace-nowrap`}>
                      {source.lastRunAt ? formatDateTime(source.lastRunAt, locale) : source.manual ? "–" : t("never")}
                    </td>
                    <td className={cell}>
                      {source.lastStatus === "ok" ? (
                        <span className={`${status} text-ok`}>{t("statusOk")}</span>
                      ) : source.lastStatus === "error" ? (
                        <span className={`${status} font-bold text-error`}>{t("statusError")}</span>
                      ) : (
                        "–"
                      )}
                    </td>
                    <td className={`${cell} min-w-48 wrap-anywhere`}>
                      <ErrorText error={source.lastError} />
                    </td>
                    <td className={numCell}>{source.newCount}</td>
                    <td className={cell}>{source.removed ? t("yes") : "–"}</td>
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

/** A short first line; a longer error keeps its full text behind the native disclosure marker. Both are plain text. */
function ErrorText({ error }: { error: string | null }) {
  if (!error) {
    return "–";
  }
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
