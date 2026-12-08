import { getTranslations } from "next-intl/server";
import { requireUser } from "@/auth/session";
import { getDb } from "@/db/client";
import { formatDateTime, localized } from "@/inbox/format";
import { listPacks, listSourceHealth } from "@/inbox/queries";

type Props = { params: Promise<{ locale: string }> };

export default async function SourcesPage({ params }: Props) {
  const { locale } = await params;
  // Read the session before touching the database: the page is rendered at request time only.
  await requireUser(locale);
  const t = await getTranslations({ locale, namespace: "Sources" });
  const db = getDb();

  const packs = await listPacks(db);
  const sections = await Promise.all(
    packs.map(async (pack) => ({ pack, sources: await listSourceHealth(db, pack.id) })),
  );

  return (
    <main className="main main-app">
      <h1>{t("title")}</h1>
      {sections.length === 0 ? <p>{t("noPacks")}</p> : null}
      {sections.map(({ pack, sources }) => (
        <section key={pack.id} className="sources-pack">
          <h2>{localized(pack.config.name, locale)}</h2>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">{t("name")}</th>
                  <th scope="col">{t("owner")}</th>
                  <th scope="col">{t("lastRun")}</th>
                  <th scope="col">{t("status")}</th>
                  <th scope="col">{t("error")}</th>
                  <th scope="col" className="num">
                    {t("newItems")}
                  </th>
                  <th scope="col">{t("removed")}</th>
                </tr>
              </thead>
              <tbody>
                {sources.map((source) => (
                  <tr key={source.id}>
                    <th scope="row">{source.name}</th>
                    <td>{source.owner}</td>
                    <td>{source.lastRunAt ? formatDateTime(source.lastRunAt, locale) : t("never")}</td>
                    <td>
                      {source.lastStatus === "ok" ? (
                        <span className="status-ok">{t("statusOk")}</span>
                      ) : source.lastStatus === "error" ? (
                        <span className="status-error">{t("statusError")}</span>
                      ) : (
                        "–"
                      )}
                    </td>
                    <td className="error-cell">{source.lastError ?? "–"}</td>
                    <td className="num">{source.newCount}</td>
                    <td>{source.removed ? t("yes") : "–"}</td>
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
