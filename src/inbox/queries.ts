import { and, asc, desc, eq, exists, gte, inArray, isNull, ne, not, sql, type SQL } from "drizzle-orm";
import type { ItemFormat } from "@/collect/format";
import type { Db } from "@/db/client";
import { itemLockOrder } from "@/db/item-lock";
import { itemReads, items, packs, readBatches, sources, type SourceStatus } from "@/db/schema";
import type { PackConfig, SourceConfig } from "@/packs/schema";
import { listSourceRecords, type SourceState, sourceState } from "@/sources/health";
import type { DiscardReason } from "./reasons";
import { matchesSearch } from "./search";

export const INBOX_PAGE_SIZE = 50;

/** The most items one bulk discard may name. A source with more is sorted in several times. */
export const MAX_BATCH_ITEMS = 10_000;

export type InboxItem = {
  id: number;
  title: string;
  url: string;
  excerpt: string;
  lang: SourceConfig["lang"];
  publishedAt: Date | null;
  collectedAt: Date;
  sourceName: string;
  sourceId: string;
  /** Whether the item was added by hand: its source then holds links from anywhere. */
  manual: boolean;
  axes: string[];
  /** Whether the reader of the inbox has read the item; always false when there is no reader. */
  read: boolean;
  /** The names of the other sources of the pack that brought the same link, in name order. */
  alsoSeenIn: string[];
  format: ItemFormat;
};

/** How many items of a view are of each format; a format with none is absent. */
export type FormatCounts = Partial<Record<ItemFormat, number>>;

export type SourceHealth = {
  id: string;
  name: string;
  owner: string;
  lastRunAt: Date | null;
  lastStatus: SourceStatus | null;
  lastError: string | null;
  /** When its site asked to be tried again, after a `postponed` attempt. */
  retryAt: Date | null;
  /** What to make of it: down, silent, or nothing special. */
  state: SourceState;
  /** Attempts since the last success. */
  failures: number;
  /** The last UTC day it gave an item that passed the filter, `YYYY-MM-DD`; null when it never did. */
  lastNewDay: string | null;
  /** The last UTC day it gave a link it had not given before, even one set aside or a duplicate. */
  lastGivenDay: string | null;
  /** Items waiting in the inbox. */
  newCount: number;
  removed: boolean;
  /** The source of the items added by hand, which is never fetched and belongs to nobody. */
  manual: boolean;
};

export type PackSummary = { id: string; config: PackConfig };

/**
 * The source name to show for an item: the one typed by the member who added it by hand, else its source's.
 * For a query that joins `items` and `sources`.
 */
export function sourceName(): SQL<string> {
  return sql<string>`coalesce(${items.sourceLabel}, ${sources.name})`;
}

/** The names of the other sources that brought the item's link, in name order; an empty list when none did. */
export function alsoSeenInNames(): SQL<string[]> {
  return sql<string[]>`array(select other.name from ${sources} as other where other.id = any(${items.alsoSeenIn}) order by other.name, other.id)`;
}

/** The items another source of the pack also brought. */
export function relayedOnly(): SQL {
  return sql`cardinality(${items.alsoSeenIn}) > 0`;
}

/** The packs of the pack files, in a stable order. An archived pack has left the private area. */
export async function listPacks(db: Db): Promise<PackSummary[]> {
  return db
    .select({ id: packs.id, config: packs.config })
    .from(packs)
    .where(isNull(packs.archivedAt))
    .orderBy(asc(packs.id));
}

/** The ids of the packs where the member owns a source that is not removed; owners are compared ignoring case. */
export async function listOwnedPackIds(db: Db, handle: string): Promise<Set<string>> {
  const rows = await db
    .selectDistinct({ packId: sources.packId })
    .from(sources)
    .where(and(isNull(sources.removedAt), sql`lower(${sources.owner}) = lower(${handle})`));
  return new Set(rows.map((row) => row.packId));
}

function normalizePage(page: number): number {
  return Number.isSafeInteger(page) && page >= 1 ? page : 1;
}

/**
 * The items still to triage for a pack, newest first (collection date when the feed gave none), 50 per
 * page. `ownerHandle` keeps only the sources owned by that member: owners keep the case written in the
 * pack file while handles are stored in lower case, so the comparison ignores case.
 *
 * `readerId` is the member looking at the inbox: each item says whether they have read it, and
 * `unreadOnly` keeps only the ones they have not. `search` keeps the items whose title or excerpt holds every
 * word typed, ignoring case and accents. `total` counts every item to triage and `unread` the reader's unread
 * ones, both before the search, `unreadOnly` and pagination; `shown` counts the items of the view itself
 * (search, `unreadOnly`, `relayedOnly` and `format` applied), which the pages follow. `formats` counts the
 * items of the view by format, before `format` is applied, so the filter can say how many each choice holds.
 */
export async function listInbox(
  db: Db,
  opts: {
    packId: string;
    ownerHandle?: string;
    page: number;
    readerId?: string;
    unreadOnly?: boolean;
    relayedOnly?: boolean;
    search?: string;
    format?: ItemFormat;
  },
): Promise<{ items: InboxItem[]; total: number; unread: number; shown: number; formats: FormatCounts }> {
  const page = normalizePage(opts.page);
  const toTriage = and(
    eq(items.packId, opts.packId),
    eq(items.state, "new"),
    opts.ownerHandle === undefined ? undefined : sql`lower(${sources.owner}) = lower(${opts.ownerHandle})`,
  );
  const readByReader: SQL =
    opts.readerId === undefined
      ? sql`false`
      : exists(
          db
            .select({ one: sql`1` })
            .from(itemReads)
            .where(and(eq(itemReads.itemId, items.id), eq(itemReads.userId, opts.readerId))),
        );
  const unread = and(toTriage, not(readByReader));
  const searched = matchesSearch(opts.search, [items.title, items.excerpt]);
  const relayed = opts.relayedOnly ? relayedOnly() : undefined;
  const narrowed = searched === undefined && relayed === undefined ? undefined : and(searched, relayed);
  const beforeFormat = and(opts.unreadOnly ? unread : toTriage, narrowed);
  const shown = opts.format === undefined ? beforeFormat : and(beforeFormat, eq(items.format, opts.format));

  const count = (where: SQL | undefined) =>
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(items)
      .innerJoin(sources, eq(items.sourceId, sources.id))
      .where(where)
      .then(([row]) => row?.total ?? 0);

  const [rows, total, unreadCount, shownCount, formatRows] = await Promise.all([
    db
      .select({
        id: items.id,
        title: items.title,
        url: items.url,
        excerpt: items.excerpt,
        lang: items.lang,
        publishedAt: items.publishedAt,
        collectedAt: items.collectedAt,
        sourceName: sourceName(),
        sourceId: items.sourceId,
        manual: sql<boolean>`${sources.type} = 'manual'`,
        axes: items.axes,
        read: sql<boolean>`${readByReader}`,
        alsoSeenIn: alsoSeenInNames(),
        format: items.format,
      })
      .from(items)
      .innerJoin(sources, eq(items.sourceId, sources.id))
      .where(shown)
      .orderBy(desc(sql`coalesce(${items.publishedAt}, ${items.collectedAt})`), desc(items.id))
      .limit(INBOX_PAGE_SIZE)
      .offset((page - 1) * INBOX_PAGE_SIZE),
    count(toTriage),
    count(unread),
    // Without a search or a filter the view is one of the two counts above: no need to count it again.
    narrowed === undefined && opts.format === undefined ? undefined : count(shown),
    db
      .select({ format: items.format, total: sql<number>`count(*)::int` })
      .from(items)
      .innerJoin(sources, eq(items.sourceId, sources.id))
      .where(beforeFormat)
      .groupBy(items.format),
  ]);

  return {
    items: rows,
    total,
    unread: unreadCount,
    shown: shownCount ?? (opts.unreadOnly ? unreadCount : total),
    formats: Object.fromEntries(formatRows.map((row) => [row.format, row.total])),
  };
}

/**
 * Marks an item read for a member. False when it already was, or when the item does not exist: the row is
 * only written for an existing item, so an unknown id never reaches the foreign key.
 *
 * The item is locked before the row is written. The foreign key takes the same lock, but after the row: `runRehash`,
 * which locks the items and then writes rows here, could wait for that row while this waits for the items.
 */
export async function markRead(db: Db, itemId: number, userId: string): Promise<boolean> {
  const added = await db
    .insert(itemReads)
    .select(
      db
        .select({ itemId: items.id, userId: sql<string>`${userId}`.as("user_id"), readAt: sql<Date>`now()`.as("read_at") })
        .from(items)
        .where(eq(items.id, itemId))
        .for("key share"),
    )
    .onConflictDoNothing()
    .returning({ itemId: itemReads.itemId });
  return added.length > 0;
}

/** Marks an item unread for a member. False when it was not read. */
export async function markUnread(db: Db, itemId: number, userId: string): Promise<boolean> {
  const removed = await db
    .delete(itemReads)
    .where(and(eq(itemReads.itemId, itemId), eq(itemReads.userId, userId)))
    .returning({ itemId: itemReads.itemId });
  return removed.length > 0;
}

/** Moves a new item to `discarded`, recording who and when. False when the item is not new. */
export async function discardItem(db: Db, itemId: number, userId: string): Promise<boolean> {
  const changed = await db
    .update(items)
    .set({ state: "discarded", decidedBy: userId, decidedAt: sql`now()` })
    .where(and(eq(items.id, itemId), eq(items.state, "new")))
    .returning({ id: items.id });
  return changed.length > 0;
}

/** The items a bulk discard may touch: the ones named, of the pack and, when it is given, of the source. */
export type DiscardScope = { packId: string; sourceId?: string; userId: string };

/**
 * Discards the named items that are still new in the scope, all at the same moment, which is what `undoDiscard`
 * recognises them by. Returns how many were discarded.
 */
export async function discardItems(db: Db, itemIds: readonly number[], scope: DiscardScope): Promise<number> {
  if (itemIds.length === 0) {
    return 0;
  }
  // Locked in the same order as every other write, so that a collection or another member sorting the same items
  // cannot deadlock with this. The lock is the one the update takes: marking an item read does not wait for it.
  const discardable = db
    .select({ id: items.id })
    .from(items)
    .where(
      and(
        inArray(items.id, [...itemIds]),
        eq(items.packId, scope.packId),
        eq(items.state, "new"),
        scope.sourceId === undefined ? undefined : eq(items.sourceId, scope.sourceId),
      ),
    )
    .orderBy(itemLockOrder)
    .for("no key update");
  const changed = await db
    .update(items)
    .set({ state: "discarded", decidedBy: scope.userId, decidedAt: sql`now()` })
    .where(and(inArray(items.id, discardable), eq(items.state, "new")))
    .returning({ id: items.id });
  return changed.length;
}

/**
 * The ids of the items of a source still to triage, `MAX_BATCH_ITEMS` at most: what a member confirms before
 * discarding them all. Null for a source the pack does not have, and for the one of the items added by hand, which
 * gathers links from anywhere.
 */
export async function listSourceUnsorted(
  db: Db,
  opts: { packId: string; sourceId: string },
): Promise<number[] | null> {
  const [source] = await db
    .select({ id: sources.id })
    .from(sources)
    .where(and(eq(sources.id, opts.sourceId), eq(sources.packId, opts.packId), ne(sources.type, "manual")));
  if (!source) {
    return null;
  }
  const rows = await db
    .select({ id: items.id })
    .from(items)
    .where(and(eq(items.packId, opts.packId), eq(items.sourceId, opts.sourceId), eq(items.state, "new")))
    .orderBy(asc(items.id))
    .limit(MAX_BATCH_ITEMS);
  return rows.map((row) => row.id);
}

/**
 * Undoes a discard of the member, of one item or of many: puts back in the inbox the items they discarded at that
 * moment, clears who, when and why, and starts their wait in the inbox again. An item put back or decided again since carries another moment or another
 * member, so it is left alone. Returns how many items came back.
 */
export async function undoDiscard(db: Db, discardId: number, userId: string): Promise<number> {
  const undoable = itemsOfDiscard(db, discardId, userId);
  const changed = await db
    .update(items)
    .set({ state: "new", decidedBy: null, decidedAt: null, discardReason: null, inboxSince: sql`now()` })
    .where(and(inArray(items.id, undoable), eq(items.state, "discarded")))
    .returning({ id: items.id });
  return changed.length;
}

/** The items the member discarded at that moment and that still are, locked as in `discardItems`. */
function itemsOfDiscard(db: Db, discardId: number, userId: string) {
  return db
    .select({ id: items.id })
    .from(items)
    .where(
      and(
        eq(items.decidedBy, userId),
        eq(items.decidedAt, sql`'epoch'::timestamptz + ${discardId}::float8 * interval '1 microsecond'`),
        eq(items.state, "discarded"),
      ),
    )
    .orderBy(itemLockOrder)
    .for("no key update");
}

/**
 * Says why the member made a discard, of one item or of many, or takes the reason back with null. It goes on every
 * item of the discard that is still discarded; when they were discarded does not move, so the undo still finds them.
 * Returns how many items that is.
 */
export async function setDiscardReason(
  db: Db,
  discardId: number,
  userId: string,
  reason: DiscardReason | null,
): Promise<number> {
  const changed = await db
    .update(items)
    .set({ discardReason: reason })
    .where(and(inArray(items.id, itemsOfDiscard(db, discardId, userId)), eq(items.state, "discarded")))
    .returning({ id: items.id });
  return changed.length;
}

/** How long after a discard the member is still offered an undo. */
export const UNDO_WINDOW_MS = 10 * 60 * 1000;

/** The start of the undo window, for a `lastDiscard` call made now. */
export function undoWindowStart(): Date {
  return new Date(Date.now() - UNDO_WINDOW_MS);
}

/** A discard that can be undone, of one item or of many. */
export type LastDiscard = {
  /** The moment of the discard in microseconds since 1970, which its items share: `undoDiscard` takes it. */
  id: number;
  /** The item of the discard that comes first in the inbox, and its title. */
  itemId: number;
  title: string;
  /** How many items are still discarded by it. */
  count: number;
  /** Why, when the member said so: the same for all its items. */
  reason: DiscardReason | null;
  at: Date;
};

/** The last discard of this member in the pack since `since`, with the items of it that are still discarded. */
export async function lastDiscard(
  db: Db,
  opts: { packId: string; userId: string; since: Date },
): Promise<LastDiscard | null> {
  const [row] = await db
    .select({
      id: sql<number>`(extract(epoch from ${items.decidedAt}) * 1000000)::bigint`.mapWith(Number),
      itemId: items.id,
      title: items.title,
      // Written out by hand, as in `listSourceHealth`: the query builder drops the table names it would need.
      count: sql<number>`(select count(*)::int from items as batch where batch.decided_by = "items"."decided_by" and batch.decided_at = "items"."decided_at" and batch.pack_id = "items"."pack_id" and batch.state = 'discarded')`,
      reason: items.discardReason,
      at: sql<Date>`${items.decidedAt}`.mapWith(items.decidedAt),
    })
    .from(items)
    .where(
      and(
        eq(items.packId, opts.packId),
        eq(items.state, "discarded"),
        eq(items.decidedBy, opts.userId),
        gte(items.decidedAt, opts.since),
      ),
    )
    .orderBy(desc(items.decidedAt), desc(sql`coalesce(${items.publishedAt}, ${items.collectedAt})`), desc(items.id))
    .limit(1);
  return row ?? null;
}

/** Who marks a page read, and which view of the inbox the page belongs to. */
export type ReadBatchView = { packId: string; userId: string; ownerHandle?: string };

/**
 * Marks read, for one member, the items of a page of their inbox, then records the ones that were unread as
 * the member's batch for the pack, replacing the previous one, so it can be undone. Only the given items that
 * belong to the view are touched: the pack, still to triage, and the member's sources when the view is "my
 * sources". Returns the ids newly marked; none when they all were read already, and then no batch is written.
 * The items are locked before the rows are written, as in `markRead`.
 */
export async function markShownRead(db: Db, itemIds: readonly number[], view: ReadBatchView): Promise<number[]> {
  if (itemIds.length === 0) {
    return [];
  }
  return db.transaction(async (tx) => {
    const added = await tx
      .insert(itemReads)
      .select(
        tx
          .select({ itemId: items.id, userId: sql<string>`${view.userId}`.as("user_id"), readAt: sql<Date>`now()`.as("read_at") })
          .from(items)
          .innerJoin(sources, eq(items.sourceId, sources.id))
          .where(
            and(
              inArray(items.id, [...itemIds]),
              eq(items.packId, view.packId),
              eq(items.state, "new"),
              view.ownerHandle === undefined ? undefined : sql`lower(${sources.owner}) = lower(${view.ownerHandle})`,
            ),
          )
          .for("key share", { of: items }),
      )
      .onConflictDoNothing()
      .returning({ itemId: itemReads.itemId });
    const marked = added.map((row) => row.itemId).sort((a, b) => a - b);
    if (marked.length > 0) {
      await tx.delete(readBatches).where(and(eq(readBatches.userId, view.userId), eq(readBatches.packId, view.packId)));
      await tx.insert(readBatches).values({ userId: view.userId, packId: view.packId, itemIds: marked });
    }
    return marked;
  });
}

/**
 * Undoes a batch of the member: the items it lists become unread again for them, and the batch is gone. False
 * when the batch does not exist or belongs to someone else; nobody else's status is ever touched.
 * The items are locked before anything is deleted, as in `markRead`.
 */
export async function undoReadBatch(db: Db, batchId: number, userId: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const ofMember = and(eq(readBatches.id, batchId), eq(readBatches.userId, userId));
    await tx
      .select({ id: items.id })
      .from(items)
      .where(inArray(items.id, tx.select({ id: sql<number>`unnest(${readBatches.itemIds})` }).from(readBatches).where(ofMember)))
      .for("key share");
    const [batch] = await tx
      .delete(readBatches)
      .where(ofMember)
      .returning({ itemIds: readBatches.itemIds });
    if (!batch) {
      return false;
    }
    if (batch.itemIds.length > 0) {
      await tx.delete(itemReads).where(and(eq(itemReads.userId, userId), inArray(itemReads.itemId, batch.itemIds)));
    }
    return true;
  });
}

/** The member's batch for the pack made since `since`, with how many items it marked read. */
export async function lastReadBatch(
  db: Db,
  opts: { packId: string; userId: string; since: Date },
): Promise<{ id: number; count: number; at: Date } | null> {
  const [row] = await db
    .select({
      id: readBatches.id,
      count: sql<number>`cardinality(${readBatches.itemIds})::int`,
      at: readBatches.createdAt,
    })
    .from(readBatches)
    .where(and(eq(readBatches.packId, opts.packId), eq(readBatches.userId, opts.userId), gte(readBatches.createdAt, opts.since)))
    .orderBy(desc(readBatches.createdAt), desc(readBatches.id))
    .limit(1);
  return row ?? null;
}

/** Where a source stands in the list: those someone has to look at first, then the others. */
const STATE_ORDER: Record<SourceState["kind"], number> = { down: 0, silent: 1, failing: 2, postponed: 3, ok: 4, unread: 4 };

/**
 * One row per source of the pack, removed ones included, with the outcome of its last attempt and its state at
 * `now`. The sources down come first, then the silent ones, those whose last attempt failed, those
 * whose site asked to wait and the others, in name order; then the source of the items added by hand, and the removed ones last.
 */
export async function listSourceHealth(db: Db, packId: string, now: Date): Promise<SourceHealth[]> {
  const [records, waiting] = await Promise.all([
    listSourceRecords(db, [packId]),
    db
      .select({ sourceId: items.sourceId, count: sql<number>`count(*)::int` })
      .from(items)
      .where(and(eq(items.packId, packId), eq(items.state, "new")))
      .groupBy(items.sourceId),
  ]);
  const newCounts = new Map(waiting.map((row) => [row.sourceId, row.count]));

  const rows = records.map((source) => ({
    id: source.id,
    name: source.name,
    owner: source.owner,
    lastRunAt: source.lastRunAt,
    lastStatus: source.lastStatus,
    lastError: source.lastError,
    retryAt: source.retryAt,
    state: sourceState(source, now),
    failures: source.consecutiveFailures,
    lastNewDay: source.lastNewDay,
    lastGivenDay: source.lastGivenDay,
    newCount: newCounts.get(source.id) ?? 0,
    removed: source.removedAt !== null,
    manual: source.type === "manual",
  }));
  // The source of the items added by hand is shown under a name of the interface, not its stored one: it comes
  // after the feeds rather than at the place of that name. The sort is stable, so the name order is kept.
  const place = (row: SourceHealth) => (row.removed ? 20 : row.manual ? 10 : STATE_ORDER[row.state.kind]);
  return rows.sort((a, b) => place(a) - place(b));
}
