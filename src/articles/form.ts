import { versionOf } from "@/drafts/version";

/* What the article form shows, for the browser and the server alike. */

/** The values of the form; `slug` is null once the article is published, since its form then sends none. */
export type ArticleFormValues = { title: string; slug: string | null; body: string; lang: string; items: string[] };

/** The form filled from an article as it is stored. */
export function articleFormOf(
  article: { title: string; slug: string; body: string; lang: string; itemIds: readonly number[] },
  published: boolean,
): ArticleFormValues {
  const { title, slug, body, lang, itemIds } = article;
  return { title, slug: published ? null : slug, body, lang, items: itemIds.map(String) };
}

/** The version of a stored article, the one its form starts from. */
export function articleVersion(article: Parameters<typeof articleFormOf>[0], published: boolean): string {
  return versionOf(articleFormOf(article, published), published);
}
