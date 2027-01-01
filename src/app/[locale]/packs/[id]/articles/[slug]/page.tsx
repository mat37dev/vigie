import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { publicArticlePath, publicArticlesPath } from "@/articles/paths";
import { LangBadge } from "@/components/lang-badge";
import { MarkdownText } from "@/components/markdown-text";
import { PublicCitedItems } from "@/components/public-cited-items";
import { PublicHeader } from "@/components/public-header";
import { SharePage } from "@/components/share-page";
import { pageFrame, pageTitle } from "@/components/ui";
import { formatDate, localized } from "@/inbox/format";
import { publicMetadata } from "@/public/metadata";
import { publicPackPath } from "@/public/params";
import { markdownToText, shorten } from "@/public/plain-text";
import { publicationPreview } from "@/public/preview";
import { requestArticle } from "@/public/request";

type Props = {
  params: Promise<{ locale: string; id: string; slug: string }>;
};

/** Longest description of a shared link: what previews show before cutting it themselves. */
const DESCRIPTION_MAX_LENGTH = 200;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, id, slug } = await params;
  const article = await requestArticle(id, slug);
  if (!article) {
    notFound();
  }
  const t = await getTranslations({ locale, namespace: "PublicArticles" });
  const kind = await getTranslations({ locale, namespace: "PublicFeed" });
  const text = markdownToText(article.body);
  return publicMetadata({
    locale,
    pathFor: (target) => publicArticlePath(target, article.pack.id, article.slug),
    title: `${article.title} · Vigie`,
    // The start of the text, so a shared link says what the article is about.
    description: text ? shorten(text, DESCRIPTION_MAX_LENGTH) : t("articleDescription", { name: localized(article.pack.config.name, locale) }),
    type: "article",
    preview: { path: publicArticlePath(locale, article.pack.id, article.slug), texts: publicationPreview(article, kind("article"), locale) },
  });
}

/**
 * A published article, readable without an account: its text, with the date of its last correction, and the
 * items it cites that are still kept, each linking to its public page. No author is named. A
 * correction expires the cache of the public pages, so it shows at the next visit.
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
  const article = await requestArticle(id, slug);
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
          <div lang={locale} className="mt-1 flex flex-wrap items-center gap-x-5 gap-y-2">
            <SharePage locale={locale} path={publicArticlePath(locale, article.pack.id, article.slug)} title={article.title} />
          </div>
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
