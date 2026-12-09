import { and, arrayContains, desc, eq, gte, sql, type SQL } from "drizzle-orm";
import type { Db } from "@/db/client";
import { items, itemSheets, packs, sources, type Impact, type SheetLang } from "@/db/schema";
import { sourceName } from "@/inbox/queries";
import type { PackConfig } from "@/packs/schema";
import type { SourceLang } from "@/retained/params";
import { sourceLang } from "@/retained/queries";
import { sheetScore } from "@/sheets/fields";

/*
 * What the public pages read. Only retained items are public, and only what their sheet says about them: the
 * queries select the public columns one by one, so the feed excerpt and the members never leave the database.
 */

export const PUBLIC_PAGE_SIZE = 20;

export type PublicPack = { id: string; config: PackConfig };

/** A retained item as a public pack page lists it. */
export type PublicItem = {
  id: number;
  title: string;
  url: string;
  /** The source's name, or the one typed by the member who added the item by hand. */
  sourceName: string;
  sourceLang: SourceLang;
  publishedAt: Date | null;
  collectedAt: Date;
  decidedAt: Date | null;
  summary: string;
  summaryLang: SheetLang;
  /** Number of criteria met, out of 6. */
  score: number;
  impact: Impact;
  axis: string;
  tags: string[];
};

export type PublicItemsQuery = {
  packId: string;
  page: number;
  axis?: string;
  tag?: string;
  lang?: SourceLang;
  /** Keeps the items kept at or after this date. */
  since?: Date;
};

function normalizePage(page: number): number {
  return Number.isSafeInteger(page) && page >= 1 ? page : 1;
}

/** A pack by id; null when it does not exist. */
export async function getPublicPack(db: Db, packId: string): Promise<PublicPack | null> {
  const [row] = await db.select({ id: packs.id, config: packs.config }).from(packs).where(eq(packs.id, packId));
  return row ?? null;
}

/**
 * The retained items of a pack with their sheet, the decision most recently made first, 20 per page. The
 * filters combine: the sheet's axis, one of its tags, the language of the item's source and the earliest
 * decision date.
 *
 * `total` counts the items that match the filters, before pagination; `packTotal` counts every retained item
 * of the pack, so the page can tell an empty pack from filters that match nothing.
 */
export async function listPublicItems(
  db: Db,
  opts: PublicItemsQuery,
): Promise<{ items: PublicItem[]; total: number; packTotal: number }> {
  const page = normalizePage(opts.page);
  const retained = and(eq(items.packId, opts.packId), eq(items.state, "retained"));
  const matching = and(
    retained,
    opts.axis === undefined ? undefined : eq(itemSheets.axis, opts.axis),
    opts.tag === undefined ? undefined : arrayContains(itemSheets.tags, [opts.tag]),
    opts.lang === undefined ? undefined : eq(sourceLang(), opts.lang),
    opts.since === undefined ? undefined : gte(items.decidedAt, opts.since),
  );

  const count = (where: SQL | undefined) =>
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(items)
      .innerJoin(itemSheets, eq(itemSheets.itemId, items.id))
      .innerJoin(sources, eq(items.sourceId, sources.id))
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
        publishedAt: items.publishedAt,
        collectedAt: items.collectedAt,
        decidedAt: items.decidedAt,
        summary: itemSheets.summary,
        summaryLang: itemSheets.summaryLang,
        authorIdentity: itemSheets.authorIdentity,
        intention: itemSheets.intention,
        freshness: itemSheets.freshness,
        evidence: itemSheets.evidence,
        crossChecked: itemSheets.crossChecked,
        relevance: itemSheets.relevance,
        impact: itemSheets.impact,
        axis: itemSheets.axis,
        tags: itemSheets.tags,
      })
      .from(items)
      .innerJoin(itemSheets, eq(itemSheets.itemId, items.id))
      .innerJoin(sources, eq(items.sourceId, sources.id))
      .where(matching)
      .orderBy(sql`${items.decidedAt} desc nulls last`, desc(items.id))
      .limit(PUBLIC_PAGE_SIZE)
      .offset((page - 1) * PUBLIC_PAGE_SIZE),
    count(matching),
    count(retained),
  ]);

  const listed = rows.map(
    ({ authorIdentity, intention, freshness, evidence, crossChecked, relevance, ...row }): PublicItem => ({
      ...row,
      score: sheetScore({ authorIdentity, intention, freshness, evidence, crossChecked, relevance }),
    }),
  );
  return { items: listed, total, packTotal };
}
