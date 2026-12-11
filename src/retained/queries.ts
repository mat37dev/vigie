import { and, arrayContains, asc, desc, eq, gte, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { user } from "@/db/auth-schema";
import type { ItemFormat } from "@/collect/format";
import type { Db } from "@/db/client";
import { items, itemSheets, sheetReviews, sources, type Impact } from "@/db/schema";
import { sourceName } from "@/inbox/queries";
import { matchesSearch } from "@/inbox/search";
import { awaitingReviewBy, openReviewOf } from "@/reviews/queries";
import { sheetScore } from "@/sheets/fields";
import type { SourceLang } from "./params";

export const RETAINED_PAGE_SIZE = 50;

/** A retained item as the Retained page lists it, with what its sheet says. */
export type RetainedItem = {
  id: number;
  title: string;
  url: string;
  sourceName: string;
  sourceLang: SourceLang;
  format: ItemFormat;
  publishedAt: Date | null;
  collectedAt: Date;
  /** When the item was kept. */
  decidedAt: Date | null;
  summary: string;
  /** Number of criteria met, out of 6. */
  score: number;
  impact: Impact;
  axis: string;
  tags: string[];
  /** Name of the member who wrote the sheet; null when their account was deleted. */
  authorName: string | null;
  /** The open review request of the sheet, if any; the ids and names are null for a deleted account. */
  review: { requestedBy: string | null; requesterName: string | null } | null;
};

export type RetainedQuery = {
  packId: string;
  page: number;
  axis?: string;
  tag?: string;
  lang?: SourceLang;
  /** Handle of the sheet's author, compared ignoring case. */
  authorHandle?: string;
  /** Keeps the items kept at or after this date. */
  since?: Date;
  /** Keeps the items with an open review request made by anyone but this member (a user id). */
  toReviewBy?: string;
  /** Keeps the items whose title, excerpt or sheet summary holds every word, ignoring case and accents. */
  search?: string;
};

/** A member, as the author filter offers them. */
export type Member = { handle: string; name: string };

/**
 * The language of an item's source. The source of the items added by hand holds items of both languages, so
 * for it the item's own language is used, as the member chose it. For a query that joins `items` and `sources`.
 */
export function sourceLang(): SQL<SourceLang> {
  return sql<SourceLang>`case when ${sources.type} = 'manual' then ${items.lang} else ${sources.lang} end`;
}

/** The member who asked for the open review of a sheet, apart from the sheet's author. */
const requester = alias(user, "review_requester");

function normalizePage(page: number): number {
  return Number.isSafeInteger(page) && page >= 1 ? page : 1;
}

/**
 * The retained items of a pack with their sheet, the decision most recently made first, 50 per page. The
 * filters combine: the sheet's axis, one of its tags, the language of the item's source, the author of the
 * sheet, the earliest decision date, the open review requests made by others and a search.
 *
 * `total` counts the items that match the filters, before pagination; `packTotal` counts every retained item
 * of the pack, so the page can tell an empty pack from filters that match nothing.
 */
export async function listRetained(
  db: Db,
  opts: RetainedQuery,
): Promise<{ items: RetainedItem[]; total: number; packTotal: number }> {
  const page = normalizePage(opts.page);
  const retained = and(eq(items.packId, opts.packId), eq(items.state, "retained"));
  const matching = and(
    retained,
    opts.axis === undefined ? undefined : eq(itemSheets.axis, opts.axis),
    opts.tag === undefined ? undefined : arrayContains(itemSheets.tags, [opts.tag]),
    opts.lang === undefined ? undefined : eq(sourceLang(), opts.lang),
    opts.authorHandle === undefined ? undefined : sql`lower(${user.handle}) = lower(${opts.authorHandle})`,
    opts.since === undefined ? undefined : gte(items.decidedAt, opts.since),
    opts.toReviewBy === undefined ? undefined : awaitingReviewBy(opts.toReviewBy),
    matchesSearch(opts.search, [items.title, items.excerpt, itemSheets.summary]),
  );

  const count = (where: SQL | undefined) =>
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(items)
      .innerJoin(itemSheets, eq(itemSheets.itemId, items.id))
      .innerJoin(sources, eq(items.sourceId, sources.id))
      .leftJoin(user, eq(itemSheets.authorId, user.id))
      .leftJoin(sheetReviews, openReviewOf(items.id))
      .where(where)
      .then(([row]) => row?.total ?? 0);

  const [rows, total, packTotal] = await Promise.all([
    db
      .select({
        id: items.id,
        title: items.title,
        url: items.url,
        sourceName: sourceName(),
        sourceLang: sourceLang(),
        format: items.format,
        publishedAt: items.publishedAt,
        collectedAt: items.collectedAt,
        decidedAt: items.decidedAt,
        summary: itemSheets.summary,
        authorIdentity: itemSheets.authorIdentity,
        intention: itemSheets.intention,
        freshness: itemSheets.freshness,
        evidence: itemSheets.evidence,
        crossChecked: itemSheets.crossChecked,
        relevance: itemSheets.relevance,
        impact: itemSheets.impact,
        axis: itemSheets.axis,
        tags: itemSheets.tags,
        authorName: user.name,
        reviewId: sheetReviews.id,
        reviewRequestedBy: sheetReviews.requestedBy,
        reviewRequesterName: requester.name,
      })
      .from(items)
      .innerJoin(itemSheets, eq(itemSheets.itemId, items.id))
      .innerJoin(sources, eq(items.sourceId, sources.id))
      .leftJoin(user, eq(itemSheets.authorId, user.id))
      // At most one open request per item, so this join never repeats an item.
      .leftJoin(sheetReviews, openReviewOf(items.id))
      .leftJoin(requester, eq(sheetReviews.requestedBy, requester.id))
      .where(matching)
      .orderBy(sql`${items.decidedAt} desc nulls last`, desc(items.id))
      .limit(RETAINED_PAGE_SIZE)
      .offset((page - 1) * RETAINED_PAGE_SIZE),
    count(matching),
    count(retained),
  ]);

  const listed = rows.map(
    ({
      authorIdentity,
      intention,
      freshness,
      evidence,
      crossChecked,
      relevance,
      reviewId,
      reviewRequestedBy,
      reviewRequesterName,
      ...row
    }): RetainedItem => ({
      ...row,
      score: sheetScore({ authorIdentity, intention, freshness, evidence, crossChecked, relevance }),
      review: reviewId === null ? null : { requestedBy: reviewRequestedBy, requesterName: reviewRequesterName },
    }),
  );
  return { items: listed, total, packTotal };
}

/** The tags used by the sheets of the pack's retained items, in alphabetical order, each once. */
export async function listRetainedTags(db: Db, packId: string): Promise<string[]> {
  const rows = await db
    .selectDistinct({ tag: sql<string>`unnest(${itemSheets.tags})`.as("tag") })
    .from(itemSheets)
    .innerJoin(items, eq(itemSheets.itemId, items.id))
    .where(and(eq(items.packId, packId), eq(items.state, "retained")))
    .orderBy(sql`tag`);
  return rows.map((row) => row.tag);
}

/** Every member, by name, for the author filter. */
export async function listMembers(db: Db): Promise<Member[]> {
  return db
    .select({ handle: user.handle, name: user.name })
    .from(user)
    .orderBy(sql`lower(${user.name})`, asc(user.handle));
}
