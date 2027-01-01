import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { publicArticlePath } from "@/articles/paths";
import type { Db } from "@/db/client";
import { articles, digests, items, itemSheets } from "@/db/schema";
import { publicDigestPath } from "@/digests/paths";
import { localized } from "@/inbox/format";
import {
  parsePackId,
  publicFeedPath,
  publicHomePath,
  publicItemPath,
  publicPackPath,
  publicSelectionPath,
  publicSiteFeedPath,
} from "./params";
import { markdownToText, shorten } from "./plain-text";
import type { PublicPack } from "./queries";
import { buildRss, type RssChannel, type RssItem } from "./rss";

/*
 * The RSS feeds: what a reader would follow on the public pages, newest first. One per pack, with its retained
 * items, their summary (never the feed excerpt), and its published digests and articles; one for the site, with
 * those of every pack still followed; and one per axis of a pack, with its retained items alone, since a digest or
 * an article covers the whole pack. Drafts never show. An entry has the same id in each feed it is in.
 */

/** Most entries in a feed: readers keep what they already fetched, so the latest are enough. */
export const FEED_SIZE = 50;

/** Longest description of a digest or an article: the start of its text, the rest is on its page. */
const TEXT_DESCRIPTION_MAX_LENGTH = 400;

/** The words of a feed, in its locale. */
export type FeedTexts = {
  /** The channel title, such as "Salesforce · Vigie". */
  title: string;
  digest: string;
  article: string;
};

type FeedOptions = { locale: string; origin: string; texts: Pick<FeedTexts, "digest" | "article"> };

/**
 * The entries of a pack's feed, or of the feed of one of its axes, newest first, `FEED_SIZE` at most, with
 * absolute links in `locale`.
 */
export async function listFeedItems(
  db: Db,
  pack: PublicPack,
  { axis, ...options }: FeedOptions & { axis?: string },
): Promise<RssItem[]> {
  return (await listEntries(db, [pack], options, axis)).map(({ entry }) => entry);
}

/** The entries of the feed of the site: those of `packs` together, each with the name of its pack as a category. */
export async function listSiteFeedItems(db: Db, packs: readonly PublicPack[], options: FeedOptions): Promise<RssItem[]> {
  const names = new Map(packs.map((pack) => [pack.id, localized(pack.config.name, options.locale)]));
  return (await listEntries(db, packs, options)).map(({ packId, entry }) => ({
    ...entry,
    categories: [names.get(packId) ?? packId, ...entry.categories],
  }));
}

/** The newest entries of `packs`, each with its pack; of the kept items of one axis alone when it is given. */
async function listEntries(
  db: Db,
  packs: readonly PublicPack[],
  { locale, origin, texts }: FeedOptions,
  axis?: string,
): Promise<Array<{ packId: string; entry: RssItem }>> {
  const packIds = packs.map((pack) => pack.id);
  const axisNames = new Map(
    packs.map((pack) => [pack.id, new Map(pack.config.axes.map(({ id, name }) => [id, localized(name, locale)]))]),
  );
  // Each kind is cut to the feed size first: whatever the mix, the newest of all are among them.
  const [kept, published, written] = await Promise.all([
    db
      .select({
        packId: items.packId,
        id: items.id,
        title: items.title,
        date: sql<Date>`coalesce(${items.decidedAt}, ${items.collectedAt})`.mapWith(items.collectedAt),
        summary: itemSheets.summary,
        axis: itemSheets.axis,
      })
      .from(items)
      .innerJoin(itemSheets, eq(itemSheets.itemId, items.id))
      .where(
        and(
          inArray(items.packId, packIds),
          eq(items.state, "retained"),
          axis === undefined ? undefined : eq(itemSheets.axis, axis),
        ),
      )
      .orderBy(sql`${items.decidedAt} desc nulls last`, desc(items.id))
      .limit(FEED_SIZE),
    axis === undefined
      ? db
          .select({
            packId: digests.packId,
            week: digests.week,
            lang: digests.lang,
            title: digests.title,
            body: digests.body,
            publishedAt: digests.publishedAt,
          })
          .from(digests)
          .where(and(inArray(digests.packId, packIds), eq(digests.state, "published")))
          .orderBy(desc(digests.publishedAt), desc(digests.id))
          .limit(FEED_SIZE)
      : [],
    axis === undefined
      ? db
          .select({
            packId: articles.packId,
            slug: articles.slug,
            title: articles.title,
            body: articles.body,
            publishedAt: articles.publishedAt,
          })
          .from(articles)
          .where(and(inArray(articles.packId, packIds), eq(articles.state, "published")))
          .orderBy(desc(articles.publishedAt), desc(articles.id))
          .limit(FEED_SIZE)
      : [],
  ]);

  const textOf = (body: string) => shorten(markdownToText(body), TEXT_DESCRIPTION_MAX_LENGTH);
  const entries: Array<{ packId: string; entry: RssItem }> = [
    ...kept.map((item) => ({
      packId: item.packId,
      entry: {
        title: item.title,
        link: `${origin}${publicItemPath(locale, item.id)}`,
        date: item.date,
        description: item.summary,
        categories: [axisNames.get(item.packId)?.get(item.axis) ?? item.axis],
      },
    })),
    ...published.flatMap((digest) =>
      digest.publishedAt
        ? [
            {
              packId: digest.packId,
              entry: {
                title: digest.title,
                link: `${origin}${publicDigestPath(locale, digest.packId, digest.week, digest.lang)}`,
                date: digest.publishedAt,
                description: textOf(digest.body),
                categories: [texts.digest],
              },
            },
          ]
        : [],
    ),
    ...written.flatMap((article) =>
      article.publishedAt
        ? [
            {
              packId: article.packId,
              entry: {
                title: article.title,
                link: `${origin}${publicArticlePath(locale, article.packId, article.slug)}`,
                date: article.publishedAt,
                description: textOf(article.body),
                categories: [texts.article],
              },
            },
          ]
        : [],
    ),
  ];
  return entries
    .sort((a, b) => b.entry.date.getTime() - a.entry.date.getTime() || a.entry.link.localeCompare(b.entry.link))
    .slice(0, FEED_SIZE);
}

const notFound = () => new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });

function rssResponse(channel: RssChannel): Response {
  return new Response(buildRss(channel), {
    headers: {
      "Content-Type": "application/rss+xml; charset=utf-8",
      // Readers poll the feed; a quarter of an hour is fresh enough for a watch kept a few times a day.
      "Cache-Control": "public, max-age=900",
    },
  });
}

type Axis = PublicPack["config"]["axes"][number];

/**
 * The response of the feed address of a pack: the RSS document, of one axis when the query names it, or a real 404
 * for an address that names no pack. An axis the pack does not have, an empty one or several are not found either:
 * an empty feed, or that of the whole pack, would look like an answer, and a reader would keep following it.
 * Kept apart from the route, which gives it the cached reads, so that it runs against a test database.
 */
export async function packFeedResponse({
  loadPack,
  listItems,
  locale,
  id,
  query,
  origin,
  texts,
}: {
  loadPack: (packId: string) => Promise<PublicPack | null>;
  listItems: (pack: PublicPack, texts: FeedTexts, axis?: string) => Promise<RssItem[]>;
  locale: string;
  id: string;
  query: URLSearchParams;
  origin: string;
  texts: (pack: PublicPack, axis?: Axis) => Promise<FeedTexts>;
}): Promise<Response> {
  const packId = parsePackId(id);
  const pack = packId === null ? null : await loadPack(packId);
  if (!pack) {
    return notFound();
  }
  const asked = query.getAll("axis");
  const axis = asked.length === 1 ? pack.config.axes.find((candidate) => candidate.id === asked[0]) : undefined;
  if (asked.length > 0 && !axis) {
    return notFound();
  }
  const words = await texts(pack, axis);
  return rssResponse({
    title: words.title,
    link: `${origin}${axis ? publicSelectionPath(locale, pack.id, { axis: axis.id }) : publicPackPath(locale, pack.id)}`,
    description: localized(pack.config.description, locale),
    language: locale,
    self: `${origin}${publicFeedPath(locale, pack.id, axis?.id)}`,
    items: await listItems(pack, words, axis?.id),
  });
}

/**
 * The response of the feed address of the site. Axes belong to a pack, and two packs may name one the same: asking
 * for one here is not found, rather than answered with everything.
 */
export async function siteFeedResponse({
  listItems,
  locale,
  query,
  origin,
  texts,
}: {
  listItems: (texts: FeedTexts) => Promise<RssItem[]>;
  locale: string;
  query: URLSearchParams;
  origin: string;
  texts: FeedTexts & { description: string };
}): Promise<Response> {
  if (query.has("axis")) {
    return notFound();
  }
  const { description, ...words } = texts;
  return rssResponse({
    title: words.title,
    link: `${origin}${publicHomePath(locale)}`,
    description,
    language: locale,
    self: `${origin}${publicSiteFeedPath(locale)}`,
    items: await listItems(words),
  });
}
