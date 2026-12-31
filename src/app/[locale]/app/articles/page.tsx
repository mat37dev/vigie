import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { articlePath, articlesPath, publicArticlePath } from "@/articles/paths";
import { listPackArticles } from "@/articles/queries";
import { requireUser } from "@/auth/session";
import { NewArticleForm } from "@/components/new-article-form";
import { pageFrame, pageTitle, sectionLabel, tab } from "@/components/ui";
import { getDb } from "@/db/client";
import { formatDate, localized } from "@/inbox/format";
import { firstValue, pickPack } from "@/inbox/params";
import { listOwnedPackIds, listPacks } from "@/inbox/queries";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const chip = "inline-flex items-center rounded px-2 text-[0.8125rem] font-bold";

export async function generateMetadata({ params }: Pick<Props, "params">): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Articles" });
  return { title: t("title") };
}

/**
 * The articles of a pack, drafts and published ones, the one most recently saved first, and the way to start
 * one. The pack is chosen like on the other private pages: the requested one, else the first where the member
 * owns a source.
 */
export default async function ArticlesPage({ params, searchParams }: Props) {
  const { locale } = await params;
  const query = await searchParams;
  // Read the session before touching the database: the page is rendered at request time only.
  const user = await requireUser(locale);
  const t = await getTranslations({ locale, namespace: "Articles" });
  const sheet = await getTranslations({ locale, namespace: "Sheet" });
  const db = getDb();

  const packs = await listPacks(db);
  const requested = firstValue(query.pack);
  const owned = packs.some((candidate) => candidate.id === requested) ? new Set<string>() : await listOwnedPackIds(db, user.handle);
  const pack = pickPack(packs, requested, owned);
  if (!pack) {
    return (
      <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
        <h1 className={pageTitle}>{t("title")}</h1>
        <p>{t("noPacks")}</p>
      </main>
    );
  }

  const articles = await listPackArticles(db, pack.id);
  const date = (value: Date) => formatDate(value, locale);

  return (
    <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
      <h1 className={`${pageTitle} mb-2`}>{t("title")}</h1>
      <p className="mt-0 mb-5 max-w-lede text-muted">{t("intro")}</p>

      <nav className="mb-6 flex flex-wrap gap-x-7 border-b border-line" aria-label={t("packs")}>
        {packs.map((candidate) => (
          <Link
            key={candidate.id}
            href={articlesPath(locale, candidate.id)}
            aria-current={candidate.id === pack.id ? "page" : undefined}
            className={tab}
          >
            {localized(candidate.config.name, locale)}
          </Link>
        ))}
      </nav>

      <section aria-labelledby="article-new" className="mb-10 max-w-measure rounded-lg border border-line bg-surface p-5 max-sm:p-4">
        <h2 id="article-new" className="mt-0 mb-1 text-[1.5rem]">
          {t("newTitle")}
        </h2>
        <p className="mt-0 mb-4 text-[0.9375rem] text-muted">{t("newHelp")}</p>
        {/* Keyed by pack, so switching tabs starts from an empty form, and by member, so nobody finds the text of another. */}
        <NewArticleForm key={`${user.id}:${pack.id}`} locale={locale} packId={pack.id} memberId={user.id} />
      </section>

      <section aria-labelledby="article-list" className="max-w-measure">
        <h2 id="article-list" className={sectionLabel}>
          {t("listTitle")}
        </h2>
        {articles.length === 0 ? (
          <p className="m-0">{t("empty")}</p>
        ) : (
          <ul className="m-0 list-none border-t border-line p-0">
            {articles.map((article) => (
              <li key={article.id} data-article={article.id} data-state={article.state} className="border-b border-line py-4">
                <h3 className="mt-0 mb-1 font-sans text-[1.1875rem] leading-[1.3] font-bold tracking-normal wrap-anywhere">
                  <Link
                    href={articlePath(locale, article.id)}
                    lang={article.lang}
                    className="text-inherit no-underline decoration-link decoration-2 hover:underline"
                  >
                    {article.title}
                  </Link>
                </h3>
                <p className="mt-0 mb-1.5 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-sm text-muted">
                  <span className={`${chip} ${article.state === "published" ? "bg-ink text-paper" : "border border-line-strong text-ink"}`}>
                    {t(`states.${article.state}`)}
                  </span>
                  <span>{sheet(`langs.${article.lang}`)}</span>
                  <span>
                    {article.correctedAt
                      ? t("correctedOn", { date: date(article.correctedAt) })
                      : article.publishedAt
                        ? t("publishedOn", { date: date(article.publishedAt) })
                        : t("updatedOn", { date: date(article.updatedAt) })}
                  </span>
                  <span className="tabular-nums">{t("itemCount", { count: article.itemCount })}</span>
                </p>
                <p className="m-0 flex flex-wrap gap-x-5 text-[0.9375rem]">
                  <Link href={articlePath(locale, article.id)} aria-label={t("editArticle", { title: article.title })} className="inline-flex min-h-8 items-center">
                    {t("edit")}
                  </Link>
                  {article.state === "published" ? (
                    <Link
                      href={publicArticlePath(locale, pack.id, article.slug)}
                      aria-label={t("publicPageOf", { title: article.title })}
                      className="inline-flex min-h-8 items-center"
                    >
                      {t("publicPage")}
                    </Link>
                  ) : null}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
