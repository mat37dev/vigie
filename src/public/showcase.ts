import { and, arrayContains, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { ItemFormat } from "@/collect/format";
import type { Db } from "@/db/client";
import { items, sources } from "@/db/schema";
import { sourceName } from "@/inbox/queries";

/*
 * The official feed of a pack: what its showcase sources publish, shown as it arrives, before any member sorted
 * it. Items a member discarded and items the filter set aside never appear; a kept item stays, marked. One that
 * expired in the inbox stays too: nobody judged it, and the inbox is no concern of the visitors. Like the
 * other public queries, it selects its columns one by one: the feed excerpt never leaves the database.
 */

export const SHOWCASE_PAGE_SIZE = 20;

/** An item of the official feed. `kept` marks an item a member kept, which has its own public page. */
export type ShowcaseItem = {
  id: number;
  title: string;
  url: string;
  sourceName: string;
  format: ItemFormat;
  publishedAt: Date | null;
  collectedAt: Date;
  axes: string[];
  kept: boolean;
};

export type ShowcaseQuery = {
  packId: string;
  page: number;
  axis?: string;
  format?: ItemFormat;
  /** Items per page, `SHOWCASE_PAGE_SIZE` unless given. */
  limit?: number;
};

/** When the item came out: its publication date, else the day it was collected. */
const shownAt = sql`coalesce(${items.publishedAt}, ${items.collectedAt})`;

/**
 * The official feed of a pack, newest first, 20 per page; `total` counts the matching items before the page. A
 * caller that shows no page numbers passes `withTotal: false`, and nothing is counted.
 */
export async function listShowcase(db: Db, opts: ShowcaseQuery & { withTotal: false }): Promise<{ items: ShowcaseItem[] }>;
export async function listShowcase(db: Db, opts: ShowcaseQuery): Promise<{ items: ShowcaseItem[]; total: number }>;
export async function listShowcase(
  db: Db,
  opts: ShowcaseQuery & { withTotal?: boolean },
): Promise<{ items: ShowcaseItem[]; total?: number }> {
  const page = Number.isSafeInteger(opts.page) && opts.page >= 1 ? opts.page : 1;
  const limit = opts.limit ?? SHOWCASE_PAGE_SIZE;
  const where = and(
    eq(items.packId, opts.packId),
    inArray(items.state, ["new", "retained", "expired"]),
    eq(sources.showcase, true),
    isNull(sources.removedAt),
    opts.axis === undefined ? undefined : arrayContains(items.axes, [opts.axis]),
    opts.format === undefined ? undefined : eq(items.format, opts.format),
  );

  const [rows, counted] = await Promise.all([
    db
      .select({
        id: items.id,
        title: items.title,
        url: items.url,
        sourceName: sourceName(),
        format: items.format,
        publishedAt: items.publishedAt,
        collectedAt: items.collectedAt,
        axes: items.axes,
        state: items.state,
      })
      .from(items)
      .innerJoin(sources, eq(items.sourceId, sources.id))
      .where(where)
      .orderBy(desc(shownAt), desc(items.id))
      .limit(limit)
      .offset((page - 1) * limit),
    opts.withTotal === false
      ? null
      : db
          .select({ total: sql<number>`count(*)::int` })
          .from(items)
          .innerJoin(sources, eq(items.sourceId, sources.id))
          .where(where),
  ]);

  const listed = rows.map(({ state, ...row }) => ({ ...row, kept: state === "retained" }));
  return counted ? { items: listed, total: counted[0]?.total ?? 0 } : { items: listed };
}
