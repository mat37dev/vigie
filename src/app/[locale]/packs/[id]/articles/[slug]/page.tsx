import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache, Suspense } from "react";
import { publicArticlePath, publicArticlesPath } from "@/articles/paths";
import { getPublishedArticle } from "@/articles/queries";
import { parseArticleSlug } from "@/articles/slug";
import { LangBadge } from "@/components/lang-badge";
import { MarkdownText } from "@/components/markdown-text";
import { PublicCitedItems } from "@/components/public-cited-items";
import { PublicHeader } from "@/components/public-header";
import { pageFrame, pageTitle } from "@/components/ui";
import { getDb } from "@/db/client";
import { formatDate, localized } from "@/inbox/format";
import { publicMetadata } from "@/public/metadata";
import { parsePackId, publicPackPath } from "@/public/params";
import { markdownToText, shorten } from "@/public/plain-text";

type Props = {
  params: Promise<{ locale: string; id: string; slug: string }>;
};

/** Longest description of a shared link: what previews show before cutting it themselves. */
const DESCRIPTION_MAX_LENGTH = 200;

// The metadata and the page read the same article: one query per request. A draft is null, like a missing one.
const loadArticle = cache(async (id: string, slug: string) => {
  const packId = parsePackId(id);
  const parsed = parseArticleSlug(slug);
  return packId === null || parsed === null ? null : getPublishedArticle(getDb(), packId, parsed);
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, id, slug } = await params;
  const article = await loadArticle(id, slug);
  if (!article) {
    notFound();
  }
  const t = await getTranslations({ locale, namespace: "PublicArticles" });
  const text = markdownToText(article.body);
  return publicMetadata({
    locale,
    pathFor: (target) => publicArticlePath(target, article.pack.id, article.slug),
    title: `${article.title} · Vigie`,
    // The start of the text, so a shared link says what the article is about.
    description: text ? shorten(text, DESCRIPTION_MAX_LENGTH) : t("articleDescription", { name: localized(article.pack.config.name, locale) }),
    type: "article",
  });
}

/**
 * A published article, readable without an account: its text, with the date of its last correction, and the
 * items it cites that are still kept, each linking to its public page. No author is named. Read at request
 * time, so a correction shows at once.
 */
export default async function PublicArticlePage({ params }: Props) {
  const locale = await getLocale();

  return (
    <>
      <PublicHeader locale={locale} current="packs" />
      <Suspense fallback={<main className={`${pageFrame} flex-1`} />}>
        <ArticleContent params={params} />
      </Suspense>
    </>
  );
}

async function ArticleContent({ params }: Props) {
  const { locale, id, slug } = await params;
  const article = await loadArticle(id, slug);
  if (!article) {
    notFound();
  }
  const t = await getTranslations({ locale, namespace: "PublicArticles" });
  const pub = await getTranslations({ locale, namespace: "Public" });
  const name = localized(article.pack.config.name, locale);
  const axes = new Map(article.pack.config.axes.map((axis) => [axis.id, localized(axis.name, locale)]));

  return (
    <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
      <p className="mt-0 mb-2 flex flex-wrap gap-x-5 text-[0.9375rem]">
        <Link href={publicArticlesPath(locale, article.pack.id)}>
          <span aria-hidden="true">← </span>
          {t("allArticles", { pack: name })}
        </Link>
      </p>
      <article className="max-w-measure" lang={article.lang}>
        <header className="mb-6">
          <h1 className={`${pageTitle} wrap-anywhere`}>{article.title}</h1>
          <p lang={locale} className="mt-2 mb-0 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[0.9375rem] text-muted">
            {article.lang === locale ? null : <LangBadge code={article.lang.toUpperCase()} label={t(`lang.${article.lang}`)} />}
            <Link href={publicPackPath(locale, article.pack.id)} className="font-bold">
              {name}
            </Link>
            <span>{t("publishedOn", { date: formatDate(article.publishedAt, locale) })}</span>
            {article.correctedAt ? (
              <span data-corrected className="font-bold text-ink">
                {t("correctedOn", { date: formatDate(article.correctedAt, locale) })}
              </span>
            ) : null}
          </p>
        </header>

        <MarkdownText body={article.body} />

        <PublicCitedItems
          locale={locale}
          packId={article.pack.id}
          items={article.items}
          heading={t("cited")}
          countLabel={t("citedCount", { count: article.items.length })}
          axisName={(axis) => axes.get(axis) ?? axis}
          summaryLangLabel={(lang) => pub(`summaryLang.${lang}`)}
        />
      </article>
    </main>
  );
}
