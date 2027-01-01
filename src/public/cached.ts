import type { MetadataRoute } from "next";
import { getPublishedArticle, listCitations, listPublishedArticles, type Citation } from "@/articles/queries";
import type { ItemFormat } from "@/collect/format";
import { getDb } from "@/db/client";
import { type Evidence, resolveEvidence } from "@/decision/queries";
import type { DigestLang } from "@/digests/fields";
import { getPublishedDigest, listPublishedDigests } from "@/digests/queries";
import { startOfDay } from "@/digests/week";
import type { SourceLang } from "@/retained/params";
import { listRetainedTags } from "@/retained/queries";
import { getReadjustmentLog, type ReadjustmentLogEntry } from "@/sources/readjustment-log";
import { getPackStats, getSiteTotals, listFirstCollected, type PackStats, type StatsWindow } from "@/stats/queries";
import { listPublicAddresses, type PublicAddresses } from "./addresses";
import { publicEntry } from "./cache-entry";
import { cachedPacks } from "./cached-packs";
import { type FeedTexts, listFeedItems, listSiteFeedItems } from "./feed";
import { getHomeCards, type HomeCard } from "./home";
import { getPublicItem, listPublicItems, listPublicSources, type PublicItemDetails, type PublicSource } from "./queries";
import type { RssItem } from "./rss";
import { listShowcase } from "./showcase";
import { listSitemapEntries } from "./sitemap";

/*
 * What the public pages show, kept in the cache shared by every instance of the site ("use cache: remote"): the
 * plain "use cache" belongs to one instance, and an item removed through another would stay on it. The entries are
 * expired by their tags after each change (`expire.ts`, `/api/revalidate`), and by themselves after a while.
 *
 * The arguments are the key of an entry. They are plain values, a day in Paris rather than the time, and never a
 * free value of an address: only `request.ts` calls these functions, with what it checked. What goes in is what the
 * public queries select, so no excerpt; the member area never reads from here.
 */

type HomeStats = Pick<PackStats, "rising" | "risingReady" | "funnel" | "daysOfData">;

/** What the home page shows of a pack besides the pack itself. */
export type HomePack = Omit<HomeCard, "pack"> & { packId: string; month: HomeStats };

/** The home page on `today`: the figures of the site, and what each pack still followed shows. */
export async function cachedHome(today: string): Promise<{ totals: Awaited<ReturnType<typeof getSiteTotals>>; packs: HomePack[] }> {
  "use cache: remote";
  publicEntry();
  const db = getDb();
  const followed = (await cachedPacks()).filter((pack) => pack.archivedAt === null);
  const [cards, totals, firstCollected] = await Promise.all([
    getHomeCards(db, followed),
    getSiteTotals(db),
    listFirstCollected(db, followed.map((pack) => pack.id)),
  ]);
  // One window per pack: the funnel covers 30 days, and the rising terms read the last eight weeks whatever the window.
  const packs = await Promise.all(
    cards.map(async ({ pack, featured, feed }) => ({
      packId: pack.id,
      featured,
      feed,
      month: await getPackStats(db, {
        pack,
        firstCollectedAt: firstCollected.get(pack.id) ?? null,
        today,
        days: 30,
        parts: ["rising", "funnel"],
      }),
    })),
  );
  return { totals, packs };
}

/** How many of the items kept last the news page of a pack shows. */
const KEPT_CARDS = 2;

/** What the news page of a pack shows on `today` around its official feed: the items kept last and the charts. */
export async function cachedNews(packId: string, today: string) {
  "use cache: remote";
  publicEntry(packId);
  const db = getDb();
  const pack = await findPack(packId);
  const loadStats = async () => {
    const firstCollectedAt = (await listFirstCollected(db, [packId])).get(packId) ?? null;
    return Promise.all([
      getPackStats(db, { pack, firstCollectedAt, today, days: 7, parts: ["rising", "daily"] }),
      getPackStats(db, { pack, firstCollectedAt, today, days: 30, parts: ["byAxis", "funnel"] }),
    ]);
  };
  const [kept, [week, month]] = await Promise.all([listPublicItems(db, { packId, page: 1, limit: KEPT_CARDS }), loadStats()]);
  return { kept, week, month };
}

/** The charts of the trends page of a pack over the `days` days that end with `today`. */
export async function cachedTrends(packId: string, today: string, days: StatsWindow) {
  "use cache: remote";
  publicEntry(packId);
  const db = getDb();
  const pack = await findPack(packId);
  const firstCollectedAt = (await listFirstCollected(db, [packId])).get(packId) ?? null;
  return getPackStats(db, { pack, firstCollectedAt, today, days, parts: ["rising", "daily", "byAxis", "funnel", "langs", "impact", "tags"] });
}

/** A page of the official feed of a pack. */
export async function cachedShowcase(packId: string, page: number, axis: string | undefined, format: ItemFormat | undefined) {
  "use cache: remote";
  publicEntry(packId);
  return listShowcase(getDb(), { packId, page, axis, format });
}

/** The filter of a cached page of the selection: one at most. `since` is the first day kept. */
export type SelectionFilter = { axis: string } | { tag: string } | { lang: SourceLang } | { since: string } | null;

/** A page of the selection of a pack, whole or with one filter. */
export async function cachedSelection(packId: string, page: number, filter: SelectionFilter) {
  "use cache: remote";
  publicEntry(packId);
  const only = filter && "since" in filter ? { since: startOfDay(filter.since) } : filter;
  return listPublicItems(getDb(), { packId, page, ...only });
}

/** The tags of the kept items of a pack, for the filter of its selection. */
export async function cachedTags(packId: string): Promise<string[]> {
  "use cache: remote";
  publicEntry(packId);
  return listRetainedTags(getDb(), packId);
}

/** Every item, article and digest that has a public page. */
export async function cachedAddresses(): Promise<PublicAddresses> {
  "use cache: remote";
  publicEntry();
  return listPublicAddresses(getDb());
}

/** A kept item, with the published articles and digests that cite it. */
export async function cachedItem(packId: string, itemId: number): Promise<{ item: PublicItemDetails; citations: Citation[] } | null> {
  "use cache: remote";
  publicEntry(packId);
  const [item, citations] = await Promise.all([getPublicItem(getDb(), itemId), listCitations(getDb(), itemId)]);
  return item && { item, citations };
}

/** A page of the published articles of a pack. */
export async function cachedArticles(packId: string, page: number) {
  "use cache: remote";
  publicEntry(packId);
  return listPublishedArticles(getDb(), packId, page);
}

/** A published article. */
export async function cachedArticle(packId: string, slug: string) {
  "use cache: remote";
  publicEntry(packId);
  return getPublishedArticle(getDb(), packId, slug);
}

/** A page of the published digests of a pack. */
export async function cachedDigests(packId: string, page: number) {
  "use cache: remote";
  publicEntry(packId);
  return listPublishedDigests(getDb(), packId, page);
}

/** A published digest. */
export async function cachedDigest(packId: string, week: string, lang: DigestLang) {
  "use cache: remote";
  publicEntry(packId);
  return getPublishedDigest(getDb(), packId, week, lang);
}

/** What the method page of a pack shows besides the pack: its sources with their keep rates, and their log. */
export async function cachedMethod(packId: string): Promise<{ sources: PublicSource[]; log: ReadjustmentLogEntry[] }> {
  "use cache: remote";
  publicEntry(packId);
  const db = getDb();
  const pack = await findPack(packId);
  const [sources, log] = await Promise.all([listPublicSources(db, packId), getReadjustmentLog(db, pack)]);
  return { sources, log };
}

/** The evidence of the decision of a pack that is still public. */
export async function cachedEvidence(packId: string): Promise<Evidence[]> {
  "use cache: remote";
  publicEntry(packId);
  const pack = await findPack(packId);
  // What is left out, and why, is for the members: it does not enter the cache.
  return (await resolveEvidence(getDb(), packId, pack.config.decision?.evidence ?? [])).shown;
}

/** The entries of the RSS feed of a pack, or of one of its axes, in a locale. */
export async function cachedFeedItems(packId: string, locale: string, origin: string, texts: FeedTexts, axis?: string): Promise<RssItem[]> {
  "use cache: remote";
  publicEntry(packId);
  return listFeedItems(getDb(), await findPack(packId), { locale, origin, texts, axis });
}

/** The entries of the RSS feed of the site, in a locale: those of the packs still followed. */
export async function cachedSiteFeedItems(locale: string, origin: string, texts: FeedTexts): Promise<RssItem[]> {
  "use cache: remote";
  publicEntry();
  const followed = (await cachedPacks()).filter((pack) => pack.archivedAt === null);
  return listSiteFeedItems(getDb(), followed, { locale, origin, texts });
}

/** The entries of the sitemap. */
export async function cachedSitemap(origin: string): Promise<MetadataRoute.Sitemap> {
  "use cache: remote";
  publicEntry();
  return listSitemapEntries(getDb(), origin);
}

/** The pack of an entry being filled. Its caller found it a moment ago; if it is gone since, nothing is kept. */
async function findPack(packId: string) {
  const pack = (await cachedPacks()).find((candidate) => candidate.id === packId);
  if (!pack) {
    throw new Error(`Unknown pack ${packId}`);
  }
  return pack;
}
