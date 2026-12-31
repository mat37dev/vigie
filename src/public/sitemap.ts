import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import type { MetadataRoute } from "next";
import { publicArticlePath, publicArticlesPath } from "@/articles/paths";
import type { Db } from "@/db/client";
import { articles, digests, items, itemSheets, packs } from "@/db/schema";
import { publicDigestPath } from "@/digests/paths";
import { LOCALES } from "@/i18n/config";
import { localeAddresses } from "./metadata";
import { packTabs, publicHomePath, publicItemPath, publicSiteMethodPath } from "./params";
import { packTabPath } from "./tab-path";

/*
 * The sitemap: every public page, once per locale. A page is listed only when its address answers a visitor, so
 * the conditions below are those of the pages: a retained item with a sheet, a published digest or article. The
 * packs are those of the home page: an archived pack keeps its addresses, but the site no longer sends anyone to
 * them, so neither does the sitemap, for the pack and for what it holds.
 */

type Page = {
  pathFor: (locale: string) => string;
  /** Left out for the pages that gather others: they change with every collection. */
  lastModified?: Date;
};

/** The public pages, with the date of their last change when it is known. */
async function listPublicPages(db: Db): Promise<Page[]> {
  const followed = isNull(packs.archivedAt);
  const [packRows, kept, published, written] = await Promise.all([
    db.select({ id: packs.id, config: packs.config }).from(packs).where(followed).orderBy(asc(packs.id)),
    db
      .select({
        id: items.id,
        // Null dates are ignored: an item whose decision has no date takes the one of its sheet.
        changedAt: sql<Date>`greatest(${items.decidedAt}, ${itemSheets.updatedAt})`.mapWith(itemSheets.updatedAt),
      })
      .from(items)
      .innerJoin(itemSheets, eq(itemSheets.itemId, items.id))
      .innerJoin(packs, eq(packs.id, items.packId))
      .where(and(eq(items.state, "retained"), followed))
      .orderBy(desc(items.id)),
    db
      .select({
        packId: digests.packId,
        week: digests.week,
        lang: digests.lang,
        publishedAt: digests.publishedAt,
        correctedAt: digests.correctedAt,
      })
      .from(digests)
      .innerJoin(packs, eq(packs.id, digests.packId))
      .where(and(eq(digests.state, "published"), followed))
      .orderBy(desc(digests.week), asc(digests.packId), asc(digests.lang)),
    db
      .select({
        packId: articles.packId,
        slug: articles.slug,
        publishedAt: articles.publishedAt,
        correctedAt: articles.correctedAt,
      })
      .from(articles)
      .innerJoin(packs, eq(packs.id, articles.packId))
      .where(and(eq(articles.state, "published"), followed))
      .orderBy(desc(articles.publishedAt), desc(articles.id)),
  ]);

  return [
    { pathFor: publicHomePath },
    { pathFor: publicSiteMethodPath },
    ...packRows.flatMap(({ id, config }): Page[] => [
      ...packTabs(config).map((tab) => ({ pathFor: (locale: string) => packTabPath(tab, locale, id) })),
      { pathFor: (locale) => publicArticlesPath(locale, id) },
    ]),
    ...written.map(({ packId, slug, publishedAt, correctedAt }) => ({
      pathFor: (locale: string) => publicArticlePath(locale, packId, slug),
      lastModified: correctedAt ?? publishedAt ?? undefined,
    })),
    ...published.map(({ packId, week, lang, publishedAt, correctedAt }) => ({
      pathFor: (locale: string) => publicDigestPath(locale, packId, week, lang),
      lastModified: correctedAt ?? publishedAt ?? undefined,
    })),
    ...kept.map(({ id, changedAt }) => ({
      pathFor: (locale: string) => publicItemPath(locale, id),
      lastModified: changedAt,
    })),
  ];
}

/**
 * The entries of the sitemap: each public page in each locale, with its address in every locale, as its own
 * metadata announces them. Kept apart from `src/app/sitemap.ts` so that it runs against a test database.
 */
export async function listSitemapEntries(db: Db, origin: string): Promise<MetadataRoute.Sitemap> {
  const pages = await listPublicPages(db);
  return pages.flatMap(({ pathFor, lastModified }) => {
    const languages = localeAddresses(pathFor, origin);
    return LOCALES.map((locale) => ({
      url: languages[locale],
      ...(lastModified ? { lastModified } : {}),
      alternates: { languages },
    }));
  });
}
