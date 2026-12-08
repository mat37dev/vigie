import { and, asc, desc, eq, gte, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { items, packs, sources, type SourceStatus } from "@/db/schema";
import type { PackConfig, SourceConfig } from "@/packs/schema";

export const INBOX_PAGE_SIZE = 50;

export type InboxItem = {
  id: number;
  title: string;
  url: string;
  excerpt: string;
  lang: SourceConfig["lang"];
  publishedAt: Date | null;
  collectedAt: Date;
  sourceName: string;
  axes: string[];
};

export type SourceHealth = {
  id: string;
  name: string;
  owner: string;
  lastRunAt: Date | null;
  lastStatus: SourceStatus | null;
  lastError: string | null;
  newCount: number;
  removed: boolean;
};

export type PackSummary = { id: string; config: PackConfig };

/** The packs known to the database, in a stable order. */
export async function listPacks(db: Db): Promise<PackSummary[]> {
  return db.select({ id: packs.id, config: packs.config }).from(packs).orderBy(asc(packs.id));
}

function normalizePage(page: number): number {
  return Number.isSafeInteger(page) && page >= 1 ? page : 1;
}

/**
 * The items still to triage for a pack, newest first (collection date when the feed gave none), 50 per
 * page. `ownerHandle` keeps only the sources owned by that member: owners keep the case written in the
 * pack file while handles are stored in lower case, so the comparison ignores case.
 */
export async function listInbox(
  db: Db,
  opts: { packId: string; ownerHandle?: string; page: number },
): Promise<{ items: InboxItem[]; total: number }> {
  const page = normalizePage(opts.page);
  const filters = and(
    eq(items.packId, opts.packId),
    eq(items.state, "new"),
    opts.ownerHandle === undefined ? undefined : sql`lower(${sources.owner}) = lower(${opts.ownerHandle})`,
  );

  const [rows, [counted]] = await Promise.all([
    db
      .select({
        id: items.id,
        title: items.title,
        url: items.url,
        excerpt: items.excerpt,
        lang: items.lang,
        publishedAt: items.publishedAt,
        collectedAt: items.collectedAt,
        sourceName: sources.name,
        axes: items.axes,
      })
      .from(items)
      .innerJoin(sources, eq(items.sourceId, sources.id))
      .where(filters)
      .orderBy(desc(sql`coalesce(${items.publishedAt}, ${items.collectedAt})`), desc(items.id))
      .limit(INBOX_PAGE_SIZE)
      .offset((page - 1) * INBOX_PAGE_SIZE),
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(items)
      .innerJoin(sources, eq(items.sourceId, sources.id))
      .where(filters),
  ]);

  return { items: rows, total: counted?.total ?? 0 };
}

/** Moves a new item to `discarded`, recording who and when; returns its pack, or null when it is not new. */
export async function discardItemInPack(db: Db, itemId: number, userId: string): Promise<{ packId: string } | null> {
  const [changed] = await db
    .update(items)
    .set({ state: "discarded", decidedBy: userId, decidedAt: sql`now()` })
    .where(and(eq(items.id, itemId), eq(items.state, "new")))
    .returning({ packId: items.packId });
  return changed ?? null;
}

/** Puts a discarded item back in the inbox and clears who and when; returns its pack, or null when it is not discarded. */
export async function restoreItemInPack(db: Db, itemId: number): Promise<{ packId: string } | null> {
  const [changed] = await db
    .update(items)
    .set({ state: "new", decidedBy: null, decidedAt: null })
    .where(and(eq(items.id, itemId), eq(items.state, "discarded")))
    .returning({ packId: items.packId });
  return changed ?? null;
}

/** Moves a new item to `discarded`, recording who and when. False when the item is not new. */
export async function discardItem(db: Db, itemId: number, userId: string): Promise<boolean> {
  return (await discardItemInPack(db, itemId, userId)) !== null;
}

/** Puts a discarded item back in the inbox and clears who and when. False when it is not discarded. */
export async function restoreItem(db: Db, itemId: number): Promise<boolean> {
  return (await restoreItemInPack(db, itemId)) !== null;
}

/** How long after a discard the member is still offered an undo. */
export const UNDO_WINDOW_MS = 10 * 60 * 1000;

/** The start of the undo window, for a `lastDiscard` call made now. */
export function undoWindowStart(): Date {
  return new Date(Date.now() - UNDO_WINDOW_MS);
}

/** The item this member discarded last in the pack since `since`, if it is still discarded. */
export async function lastDiscard(
  db: Db,
  opts: { packId: string; userId: string; since: Date },
): Promise<{ id: number; title: string } | null> {
  const [row] = await db
    .select({ id: items.id, title: items.title })
    .from(items)
    .where(
      and(
        eq(items.packId, opts.packId),
        eq(items.state, "discarded"),
        eq(items.decidedBy, opts.userId),
        gte(items.decidedAt, opts.since),
      ),
    )
    .orderBy(desc(items.decidedAt), desc(items.id))
    .limit(1);
  return row ?? null;
}

/** One row per source of the pack, removed ones included, with the outcome of its last run. */
export async function listSourceHealth(db: Db, packId: string): Promise<SourceHealth[]> {
  const rows = await db
    .select({
      id: sources.id,
      name: sources.name,
      owner: sources.owner,
      lastRunAt: sources.lastRunAt,
      lastStatus: sources.lastStatus,
      lastError: sources.lastError,
      // Written out by hand: in a single-table select the query builder drops table qualifiers, which
      // would make the inner `source_id` and the outer `id` ambiguous.
      newCount: sql<number>`(select count(*)::int from items as inbox_items where inbox_items.pack_id = ${packId} and inbox_items.source_id = "sources"."id" and inbox_items.state = 'new')`,
      removedAt: sources.removedAt,
    })
    .from(sources)
    .where(eq(sources.packId, packId))
    .orderBy(sql`${sources.removedAt} is not null`, asc(sources.name), asc(sources.id));

  return rows.map(({ removedAt, ...row }) => ({ ...row, removed: removedAt !== null }));
}
