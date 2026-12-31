import { asc, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { articles, digests, items, itemSheets } from "@/db/schema";

/**
 * What has a public page of its own, besides the packs: the kept items, the published articles (by slug) and
 * digests (`<monday>-<lang>`), by pack. An archived pack keeps its pages, so it is here too.
 */
export type PublicAddresses = Record<string, { items: number[]; articles: string[]; digests: string[] }>;

/**
 * Every public address. Read before the page of an item, an article or a digest, so that an address that names
 * nothing is known without a query, and without a cache entry of its own.
 */
export async function listPublicAddresses(db: Db): Promise<PublicAddresses> {
  const [kept, written, published] = await Promise.all([
    db
      .select({ packId: items.packId, id: items.id })
      .from(items)
      .innerJoin(itemSheets, eq(itemSheets.itemId, items.id))
      .where(eq(items.state, "retained"))
      .orderBy(asc(items.id)),
    db
      .select({ packId: articles.packId, slug: articles.slug })
      .from(articles)
      .where(eq(articles.state, "published"))
      .orderBy(asc(articles.id)),
    db
      .select({ packId: digests.packId, week: digests.week, lang: digests.lang })
      .from(digests)
      .where(eq(digests.state, "published"))
      .orderBy(asc(digests.id)),
  ]);

  const addresses: PublicAddresses = {};
  const of = (packId: string) => (addresses[packId] ??= { items: [], articles: [], digests: [] });
  for (const { packId, id } of kept) of(packId).items.push(id);
  for (const { packId, slug } of written) of(packId).articles.push(slug);
  for (const { packId, week, lang } of published) of(packId).digests.push(`${week}-${lang}`);
  return addresses;
}
