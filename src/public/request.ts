import { connection } from "next/server";
import { cache } from "react";
import { type PublicArticle, listPublishedArticles, PUBLIC_ARTICLES_PAGE_SIZE } from "@/articles/queries";
import { parseArticleSlug } from "@/articles/slug";
import type { ItemFormat } from "@/collect/format";
import { getDb } from "@/db/client";
import { parseDigestSlug } from "@/digests/paths";
import { listPublishedDigests, PUBLIC_DIGESTS_PAGE_SIZE, type PublicDigest } from "@/digests/queries";
import { startOfDay } from "@/digests/week";
import { parseItemId } from "@/inbox/params";
import { firstDayOf, type StatsWindow } from "@/stats/queries";
import {
  cachedAddresses,
  cachedArticle,
  cachedArticles,
  cachedDigest,
  cachedDigests,
  cachedEvidence,
  cachedFeedItems,
  cachedHome,
  cachedItem,
  cachedMethod,
  cachedNews,
  cachedSelection,
  cachedShowcase,
  cachedSiteFeedItems,
  cachedSitemap,
  cachedTags,
  cachedTrends,
  type SelectionFilter,
} from "./cached";
import { cachedPacks } from "./cached-packs";
import { todayIn } from "./calendar";
import type { FeedTexts } from "./feed";
import { type PublicFilters, type PublicPeriod, parsePackId } from "./params";
import { listPublicItems, PUBLIC_PAGE_SIZE, type PublicPackSummary } from "./queries";
import { listShowcase, SHOWCASE_PAGE_SIZE } from "./showcase";

/*
 * What the public pages and feeds read, from an address to the cache. Three rules hold here:
 *
 * - each function first waits for a request (`connection`), so the build never reads the database, and nothing the
 *   cache holds is written into a page built ahead, where expiring a tag would not reach it on every host;
 * - an address cannot fill the cache: what it names is looked up in lists already there, and what it may ask freely
 *   (combined filters, a search, far pages) is read from the database without being kept;
 * - within a request each thing is read once (React's `cache`), by the metadata and the page alike.
 */

/** Pages of a list kept in the cache; the next ones, seldom opened, are read from the database at each visit. */
export const CACHED_PAGES = 5;

/** The current day in Paris. The pages of a request agree on it. */
export const requestToday = cache(async (): Promise<string> => {
  await connection();
  return todayIn(new Date());
});

const requestAllPacks = cache(async () => {
  await connection();
  return cachedPacks();
});

/** The packs still followed: the public header, the home page and the method page list them. */
export async function requestPublicPacks(): Promise<PublicPackSummary[]> {
  return (await requestAllPacks()).filter((pack) => pack.archivedAt === null);
}

/** The pack an address names, archived or not; null when there is none. */
export async function requestPack(id: string): Promise<PublicPackSummary | null> {
  const packId = parsePackId(id);
  return (await requestAllPacks()).find((pack) => pack.id === packId) ?? null;
}

const requestAddresses = cache(async () => {
  await connection();
  return cachedAddresses();
});

export async function requestHome() {
  return cachedHome(await requestToday());
}

export async function requestNews(packId: string) {
  return cachedNews(packId, await requestToday());
}

/** The charts of the trends page. The period is one of three (`parseTrendsWindow`), so at most three entries a day. */
export async function requestTrends(packId: string, days: StatsWindow) {
  return cachedTrends(packId, await requestToday(), days);
}

/**
 * A page of a list. The first page, cached, gives the total: a page past the last one is empty without being read,
 * the first ones come from the cache, the others from the database.
 */
async function pageOf<List extends { total: number }>(
  page: number,
  size: number,
  read: { cached: (page: number) => Promise<List>; direct: (page: number) => Promise<List>; empty: (first: List) => List },
): Promise<List> {
  const first = await read.cached(1);
  if (page <= 1) {
    return first;
  }
  if ((page - 1) * size >= first.total) {
    return read.empty(first);
  }
  return page <= CACHED_PAGES ? read.cached(page) : read.direct(page);
}

/** A page of the official feed of a pack. The axis is one of the pack's, the format one the page offers. */
export async function requestShowcase(packId: string, view: { page: number; axis?: string; format?: ItemFormat }) {
  await connection();
  return pageOf(view.page, SHOWCASE_PAGE_SIZE, {
    cached: (page) => cachedShowcase(packId, page, view.axis, view.format),
    direct: (page) => listShowcase(getDb(), { packId, page, axis: view.axis, format: view.format }),
    empty: ({ total }) => ({ items: [], total }),
  });
}

const PERIOD_DAYS: Record<PublicPeriod, number> = { "7d": 7, "30d": 30, "90d": 90 };

/** The filters of a selection as single ones: none, one, or several to combine. The search is not one: see below. */
function selectionFilters(filters: PublicFilters, today: string): Array<NonNullable<SelectionFilter>> {
  return [
    ...(filters.axis ? [{ axis: filters.axis }] : []),
    ...(filters.tag ? [{ tag: filters.tag }] : []),
    ...(filters.lang ? [{ lang: filters.lang }] : []),
    // Whole days in Paris, today included, like the windows of the charts.
    ...(filters.period ? [{ since: firstDayOf(PERIOD_DAYS[filters.period], today) }] : []),
  ];
}

/** A page of the selection of a pack, and the tags to filter it by. The axis is one of the pack's. */
export async function requestSelection(packId: string, filters: PublicFilters, page: number) {
  const asked = selectionFilters(filters, await requestToday());
  const tags = await cachedTags(packId);
  const direct = (wanted: number) => {
    const { since, ...others }: { since?: string } = Object.assign({}, ...asked);
    return listPublicItems(getDb(), { packId, page: wanted, ...others, since: since ? startOfDay(since) : undefined, search: filters.q });
  };

  // A tag is typed freely in an address: one that no sheet has matches nothing.
  if (filters.tag && !tags.includes(filters.tag)) {
    const { packTotal } = await cachedSelection(packId, 1, null);
    return { items: [], total: 0, packTotal, tags };
  }
  // Every combination of filters, and every text searched, would be an entry of its own, seldom read twice.
  if (asked.length > 1 || filters.q !== undefined) {
    return { ...(await direct(page)), tags };
  }
  const list = await pageOf(page, PUBLIC_PAGE_SIZE, {
    cached: (wanted) => cachedSelection(packId, wanted, asked[0] ?? null),
    direct,
    empty: ({ total, packTotal }) => ({ items: [], total, packTotal }),
  });
  return { ...list, tags };
}

/** A kept item with what cites it; null when the address names none. */
export const requestItem = cache(async (id: string) => {
  const itemId = parseItemId(id);
  if (itemId === null) {
    return null;
  }
  const owner = Object.entries(await requestAddresses()).find(([, { items }]) => items.includes(itemId));
  return owner ? cachedItem(owner[0], itemId) : null;
});

export async function requestArticles(packId: string, page: number) {
  await connection();
  return pageOf(page, PUBLIC_ARTICLES_PAGE_SIZE, {
    cached: (wanted) => cachedArticles(packId, wanted),
    direct: (wanted) => listPublishedArticles(getDb(), packId, wanted),
    empty: ({ total }) => ({ articles: [], total }),
  });
}

export async function requestDigests(packId: string, page: number) {
  await connection();
  return pageOf(page, PUBLIC_DIGESTS_PAGE_SIZE, {
    cached: (wanted) => cachedDigests(packId, wanted),
    direct: (wanted) => listPublishedDigests(getDb(), packId, wanted),
    empty: ({ total }) => ({ digests: [], total }),
  });
}

/** What an address of a pack holds, when the pack has any. */
async function addressesOf(id: string) {
  const packId = parsePackId(id);
  const addresses = await requestAddresses();
  return packId !== null && Object.hasOwn(addresses, packId) ? { packId, ...addresses[packId] } : null;
}

/** A published article; null for a draft, like for an address that names nothing. */
export const requestArticle = cache(async (id: string, slug: string): Promise<PublicArticle | null> => {
  const pack = await addressesOf(id);
  const parsed = parseArticleSlug(slug);
  return pack && parsed && pack.articles.includes(parsed) ? cachedArticle(pack.packId, parsed) : null;
});

/** A published digest; null for a draft, like for an address that names nothing. */
export const requestDigest = cache(async (id: string, slug: string): Promise<PublicDigest | null> => {
  const pack = await addressesOf(id);
  const parsed = parseDigestSlug(slug);
  return pack && parsed && pack.digests.includes(`${parsed.week}-${parsed.lang}`)
    ? cachedDigest(pack.packId, parsed.week, parsed.lang)
    : null;
});

export async function requestMethod(packId: string) {
  await connection();
  return cachedMethod(packId);
}

export async function requestEvidence(packId: string) {
  await connection();
  return cachedEvidence(packId);
}

/** The entries of the feed of a pack. The axis is one of the pack's. */
export async function requestFeedItems(packId: string, locale: string, origin: string, texts: FeedTexts, axis?: string) {
  await connection();
  return cachedFeedItems(packId, locale, origin, texts, axis);
}

export async function requestSiteFeedItems(locale: string, origin: string, texts: FeedTexts) {
  await connection();
  return cachedSiteFeedItems(locale, origin, texts);
}

export async function requestSitemap(origin: string) {
  await connection();
  return cachedSitemap(origin);
}
