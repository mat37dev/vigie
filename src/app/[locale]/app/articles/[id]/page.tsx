import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { articlesPath, publicArticlePath, publicArticlesPath } from "@/articles/paths";
import { getArticle, listCitableItems } from "@/articles/queries";
import { requireUser } from "@/auth/session";
import { ArticleForm } from "@/components/article-form";
import { pageFrame, pageTitle } from "@/components/ui";
import { getDb } from "@/db/client";
import { formatDate, localized } from "@/inbox/format";
import { parseItemId } from "@/inbox/params";

type Props = { params: Promise<{ locale: string; id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "ArticleForm" });
  return { title: t("metaTitle") };
}

/**
 * Where an article is written: its title, address, language and Markdown text, with a preview, and the items it
 * cites, chosen among the retained items of its pack. A draft is saved or published; a published article is
 * corrected.
 */
export default async function ArticlePage({ params }: Props) {
  const { locale, id } = await params;
  // Read the session before touching the database: the page is rendered at request time only.
  const user = await requireUser(locale);
  const articleId = parseItemId(id);
  if (articleId === null) {
    notFound();
  }
  const db = getDb();
  const article = await getArticle(db, articleId);
  if (!article) {
    notFound();
  }
  const candidates = await listCitableItems(db, article.pack.id);
  const t = await getTranslations({ locale, namespace: "ArticleForm" });
  const published = article.state === "published";
  const axisNames = new Map(article.pack.config.axes.map((axis) => [axis.id, localized(axis.name, locale)]));
  const axisName = (axis: string | null) => (axis ? (axisNames.get(axis) ?? axis) : null);

  return (
    <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
      <div className="max-w-measure">
        <p className="mt-0 mb-2">
          <Link href={articlesPath(locale, article.pack.id)} className="text-[0.9375rem]">
            <span aria-hidden="true">← </span>
            {t("back")}
          </Link>
        </p>
        <h1 className={`${pageTitle} mb-1`}>{t(published ? "titlePublished" : "titleDraft")}</h1>
        <p className="mt-0 mb-4 text-muted">{localized(article.pack.config.name, locale)}</p>
        <div className="mb-8 border-l-4 border-line-strong bg-surface px-3.5 py-2.5">
          <p className="m-0">
            {published && article.publishedAt ? t("publishedNote", { date: formatDate(article.publishedAt, locale) }) : t("draftNote")}
          </p>
          {published ? (
            <p className="mt-1 mb-0">
              <Link href={publicArticlePath(locale, article.pack.id, article.slug)}>{t("viewPublic")}</Link>
            </p>
          ) : null}
        </div>

        <ArticleForm
          // Next.js keeps a page left in memory: another member who signs in must not find what was typed there.
          key={user.id}
          memberId={user.id}
          locale={locale}
          articleId={article.id}
          published={published}
          addressPrefix={`${publicArticlesPath(locale, article.pack.id)}/`}
          initial={{
            title: article.title,
            slug: article.slug,
            body: article.body,
            lang: article.lang,
            items: article.items.map((item) => String(item.id)),
          }}
          items={article.items.map((item) => ({ id: String(item.id), title: item.title, axis: axisName(item.axis), retained: item.retained }))}
          candidates={candidates.map((item) => ({ id: String(item.id), title: item.title, axis: axisName(item.axis) }))}
        />
      </div>
    </main>
  );
}
