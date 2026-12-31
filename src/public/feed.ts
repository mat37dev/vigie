import { and, desc, eq, sql } from "drizzle-orm";
import { publicArticlePath } from "@/articles/paths";
import type { Db } from "@/db/client";
import { articles, digests, items, itemSheets } from "@/db/schema";
import { publicDigestPath } from "@/digests/paths";
import { localized } from "@/inbox/format";
import { parsePackId, publicFeedPath, publicItemPath, publicPackPath } from "./params";
import { markdownToText, shorten } from "./plain-text";
import type { PublicPack } from "./queries";
import { buildRss, type RssItem } from "./rss";

/*
 * The RSS feed of a pack: what a reader would follow on its public pages, newest first. Its retained items,
 * with their summary (never the feed excerpt), and its published digests and articles. Drafts never show.
 */

/** Most entries in a feed: readers keep what they already fetched, so the latest are enough. */
export const FEED_SIZE = 50;

/** Longest description of a digest or an article: the start of its text, the rest is on its page. */
const TEXT_DESCRIPTION_MAX_LENGTH = 400;

/** The words of the feed, in its locale. */
export type FeedTexts = {
  /** The channel title, such as "Salesforce · Vigie". */
  title: string;
  digest: string;
  article: string;
};

/** The entries of a pack's feed, newest first, `FEED_SIZE` at most, with absolute links in `locale`. */
export async function listFeedItems(
  db: Db,
  pack: PublicPack,
  { locale, origin, texts }: { locale: string; origin: string; texts: FeedTexts },
): Promise<RssItem[]> {
  const axisNames = new Map(pack.config.axes.map((axis) => [axis.id, localized(axis.name, locale)]));
  // Each kind is cut to the feed size first: whatever the mix, the newest of all are among them.
  const [kept, published, written] = await Promise.all([
    db
      .select({
        id: items.id,
        title: items.title,
        date: sql<Date>`coalesce(${items.decidedAt}, ${items.collectedAt})`.mapWith(items.collectedAt),
        summary: itemSheets.summary,
        axis: itemSheets.axis,
      })
      .from(items)
      .innerJoin(itemSheets, eq(itemSheets.itemId, items.id))
      .where(and(eq(items.packId, pack.id), eq(items.state, "retained")))
      .orderBy(sql`${items.decidedAt} desc nulls last`, desc(items.id))
      .limit(FEED_SIZE),
    db
      .select({ week: digests.week, lang: digests.lang, title: digests.title, body: digests.body, publishedAt: digests.publishedAt })
      .from(digests)
      .where(and(eq(digests.packId, pack.id), eq(digests.state, "published")))
      .orderBy(desc(digests.publishedAt), desc(digests.id))
      .limit(FEED_SIZE),
    db
      .select({ slug: articles.slug, title: articles.title, body: articles.body, publishedAt: articles.publishedAt })
      .from(articles)
      .where(and(eq(articles.packId, pack.id), eq(articles.state, "published")))
      .orderBy(desc(articles.publishedAt), desc(articles.id))
      .limit(FEED_SIZE),
  ]);

  const textOf = (body: string) => shorten(markdownToText(body), TEXT_DESCRIPTION_MAX_LENGTH);
  const entries: RssItem[] = [
    ...kept.map((item) => ({
      title: item.title,
      link: `${origin}${publicItemPath(locale, item.id)}`,
      date: item.date,
      description: item.summary,
      categories: [axisNames.get(item.axis) ?? item.axis],
    })),
    ...published.flatMap((digest) =>
      digest.publishedAt
        ? [
            {
              title: digest.title,
              link: `${origin}${publicDigestPath(locale, pack.id, digest.week, digest.lang)}`,
              date: digest.publishedAt,
              description: textOf(digest.body),
              categories: [texts.digest],
            },
          ]
        : [],
    ),
    ...written.flatMap((article) =>
      article.publishedAt
        ? [
            {
              title: article.title,
              link: `${origin}${publicArticlePath(locale, pack.id, article.slug)}`,
              date: article.publishedAt,
              description: textOf(article.body),
              categories: [texts.article],
            },
          ]
        : [],
    ),
  ];
  return entries.sort((a, b) => b.date.getTime() - a.date.getTime() || a.link.localeCompare(b.link)).slice(0, FEED_SIZE);
}

const notFound = () => new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });

/**
 * The response of the feed address of a pack: the RSS document, or a real 404 for an address that names no
 * pack. Kept apart from the route, which gives it the cached reads, so that it runs against a test database.
 */
export async function packFeedResponse({
  loadPack,
  listItems,
  locale,
  id,
  origin,
  texts,
}: {
  loadPack: (packId: string) => Promise<PublicPack | null>;
  listItems: (pack: PublicPack, texts: FeedTexts) => Promise<RssItem[]>;
  locale: string;
  id: string;
  origin: string;
  texts: (pack: PublicPack) => Promise<FeedTexts>;
}): Promise<Response> {
  const packId = parsePackId(id);
  const pack = packId === null ? null : await loadPack(packId);
  if (!pack) {
    return notFound();
  }
  const words = await texts(pack);
  const body = buildRss({
    title: words.title,
    link: `${origin}${publicPackPath(locale, pack.id)}`,
    description: localized(pack.config.description, locale),
    language: locale,
    self: `${origin}${publicFeedPath(locale, pack.id)}`,
    items: await listItems(pack, words),
  });
  return new Response(body, {
    headers: {
      "Content-Type": "application/rss+xml; charset=utf-8",
      // Readers poll the feed; a quarter of an hour is fresh enough for a watch kept a few times a day.
      "Cache-Control": "public, max-age=900",
    },
  });
}
