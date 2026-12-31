import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { publicArticlePath, publicArticlesPath } from "@/articles/paths";
import { PUBLIC_ARTICLES_PAGE_SIZE } from "@/articles/queries";
import { LangBadge } from "@/components/lang-badge";
import { LastPageLink, Pagination } from "@/components/pagination";
import { PackTabs } from "@/components/pack-tabs";
import { PublicHeader } from "@/components/public-header";
import { pageFrame, pageTitle } from "@/components/ui";
import { formatDate, localized } from "@/inbox/format";
import { firstValue, parsePage } from "@/inbox/params";
import { publicMetadata } from "@/public/metadata";
import { requestArticles, requestPack } from "@/public/request";

type Props = {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { locale, id } = await params;
  const pack = await requestPack(id);
  if (!pack) {
    notFound();
  }
  const page = parsePage(firstValue((await searchParams).page));
  const t = await getTranslations({ locale, namespace: "PublicArticles" });
  const name = localized(pack.config.name, locale);
  return publicMetadata({
    locale,
    pathFor: (target) => publicArticlesPath(target, pack.id, page),
    title: t("metaTitle", { name }),
    description: t("metaDescription", { name }),
    type: "website",
  });
}

/**
 * The published articles of a pack, the latest published first, readable without an account. Drafts never
 * show. Publishing one expires the cache of the public pages, so it appears at the next visit.
 */
export default async function PublicArticlesPage({ params, searchParams }: Props) {
  const locale = await getLocale();

  return (
    <>
      <PublicHeader locale={locale} current="packs" />
      <Suspense fallback={<main className={`${pageFrame} flex-1`} />}>
        <ArticlesContent params={params} searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function ArticlesContent({ params, searchParams }: Props) {
  const { locale, id } = await params;
  const pack = await requestPack(id);
  if (!pack) {
    notFound();
  }
  const page = parsePage(firstValue((await searchParams).page));
  const t = await getTranslations({ locale, namespace: "PublicArticles" });
  const name = localized(pack.config.name, locale);
  const { articles, total } = await requestArticles(pack.id, page);
  const lastPage = Math.max(1, Math.ceil(total / PUBLIC_ARTICLES_PAGE_SIZE));

  return (
    <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
      <PackTabs locale={locale} pack={pack} current="digests" under />
      <h1 className={pageTitle}>{t("title")}</h1>
      <p className="mt-2 mb-8 max-w-lede text-[1.0625rem] leading-normal">{t("intro", { name })}</p>

      {total === 0 ? (
        <p className="max-w-measure font-bold">{t("empty")}</p>
      ) : articles.length === 0 ? (
        <LastPageLink locale={locale} href={publicArticlesPath(locale, pack.id, lastPage)} />
      ) : (
        <ul className="m-0 max-w-measure list-none border-t border-line p-0">
          {articles.map((article) => (
            <li key={article.slug} data-article={article.slug} className="border-b border-line py-4">
              <h2 className="mt-0 mb-1 flex items-start gap-2 font-sans text-[1.1875rem] leading-[1.3] font-bold tracking-normal wrap-anywhere">
                <Link
                  href={publicArticlePath(locale, pack.id, article.slug)}
                  lang={article.lang}
                  className="min-w-0 text-inherit no-underline decoration-link decoration-2 hover:underline"
                >
                  {article.title}
                </Link>
                {article.lang === locale ? null : <LangBadge code={article.lang.toUpperCase()} label={t(`lang.${article.lang}`)} />}
              </h2>
              <p className="m-0 flex flex-wrap gap-x-3.5 text-sm text-muted">
                <span>{t("publishedOn", { date: formatDate(article.publishedAt, locale) })}</span>
                {article.correctedAt ? <span>{t("correctedOn", { date: formatDate(article.correctedAt, locale) })}</span> : null}
              </p>
            </li>
          ))}
        </ul>
      )}

      <Pagination locale={locale} page={page} lastPage={lastPage} pathFor={(target) => publicArticlesPath(locale, pack.id, target)} />
    </main>
  );
}
