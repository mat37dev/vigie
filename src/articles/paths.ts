/** Path of the private list of articles, for a locale and a pack (the default pack without one). */
export function articlesPath(locale: string, packId?: string): string {
  return `/${locale}/app/articles${packId ? `?pack=${encodeURIComponent(packId)}` : ""}`;
}

/** Path of the private page where an article is written, for a locale. */
export function articlePath(locale: string, articleId: number): string {
  return `/${locale}/app/articles/${articleId}`;
}

/** Path of the public list of a pack's published articles, for a locale and a page. */
export function publicArticlesPath(locale: string, packId: string, page = 1): string {
  return `/${locale}/packs/${encodeURIComponent(packId)}/articles${page > 1 ? `?page=${page}` : ""}`;
}

/** Path of the public page of a published article, named by its slug, which is unique within the pack. */
export function publicArticlePath(locale: string, packId: string, slug: string): string {
  return `/${locale}/packs/${encodeURIComponent(packId)}/articles/${slug}`;
}
