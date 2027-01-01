import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { articleItems, digestItems, filterSamples, items, itemSheets, sheetReviews, type ItemState } from "@/db/schema";
import { MANUAL_SOURCE_KEY } from "@/packs/schema";
import { sha256, urlHash } from "./normalize";
import { REPORT_MAX_ROWS, shortTitle, table } from "./text-table";

/** A stored item, as the choice between several of them needs it. */
export type RehashItem = {
  id: number;
  packId: string;
  sourceId: string;
  url: string;
  urlHash: string;
  title: string;
  state: ItemState;
  alsoSeenIn: string[];
  /** When it last came back to the inbox, which starts its wait again; null if it never did. */
  inboxSince: Date | null;
  /** A member wrote something on it, cited it or typed it: such an item is never deleted. */
  hasWork: boolean;
};

/** The items of a pack that are one link under the current rules. */
export type RehashGroup = {
  /** The item that carries the link from now on. */
  kept: RehashItem;
  /** Deleted: what they had is moved to the kept one. */
  removed: RehashItem[];
  /** Left as they are because of what a member did on them, for the members to sort out. */
  apart: RehashItem[];
};

type HashChange = { id: number; from: string; to: string };

export type RehashPlan = {
  examined: number;
  /** The items whose hash changes, without the removed ones. Those that free a hash come before those that take it. */
  hashes: HashChange[];
  /** The links stored more than once, in the order of the kept items. */
  groups: RehashGroup[];
};

/**
 * How much an item is worth keeping when the same link has several. A decision beats an item to sort. An item to
 * sort beats an expired one, whatever that one holds, or the link would leave the inbox unsorted. An expired one
 * beats one the terms set aside, which could be promoted, or purged and collected again: the link would come back.
 */
function rank({ state, hasWork }: Pick<RehashItem, "state"> & { hasWork?: boolean }): number {
  if (state === "retained") return 5;
  if (state === "expired") return 1;
  if (state === "filtered") return 0;
  if (hasWork) return 4;
  return state === "discarded" ? 3 : 2;
}

/** Whether nothing a member did is lost with `item`. A discard may go only if the item kept was decided on too. */
function isRemovable(item: RehashItem, kept: RehashItem): boolean {
  if (item.hasWork) return false;
  return item.state !== "discarded" || kept.state === "discarded" || kept.state === "retained";
}

/** The item to keep first; among equals, the one stored first (a promotion moves `collected_at`, not the id). */
function byWorth(a: { id: number; state: ItemState; hasWork?: boolean }, b: typeof a): number {
  return rank(b) - rank(a) || a.id - b.id;
}

/** Set the hashes given, in one statement. An item whose hash moved meanwhile is left alone. */
async function setHashes(db: Db, changes: HashChange[]): Promise<void> {
  const CHUNK = 1000;
  for (let start = 0; start < changes.length; start += CHUNK) {
    const values = changes.slice(start, start + CHUNK).map(({ id, from, to }) => sql`(${id}::int, ${from}::text, ${to}::text)`);
    await db.execute(sql`
      update items set url_hash = change.new_hash
      from (values ${sql.join(values, sql`, `)}) as change (id, old_hash, new_hash)
      where items.id = change.id and items.url_hash = change.old_hash
    `);
  }
}

async function findFormer(db: Db, packId: string, former: ReadonlyMap<string, readonly string[]>): Promise<HashChange[]> {
  const currentOf = new Map([...former].flatMap(([current, hashes]) => hashes.map((hash) => [hash, current] as const)));
  if (currentOf.size === 0) return [];
  const rows = await db
    .select({ id: items.id, urlHash: items.urlHash, state: items.state })
    .from(items)
    .where(and(eq(items.packId, packId), inArray(items.urlHash, [...former.keys(), ...currentOf.keys()])));

  // A link already stored under its current hash needs nothing.
  const settled = new Set(rows.map((row) => row.urlHash).filter((hash) => former.has(hash)));
  const changes: HashChange[] = [];
  for (const row of rows.sort(byWorth)) {
    const current = currentOf.get(row.urlHash);
    if (current === undefined || settled.has(current)) continue;
    settled.add(current);
    changes.push({ id: row.id, from: row.urlHash, to: current });
  }
  return changes;
}

/**
 * Give their current hash to the items of a pack still stored under a former one, so that a link the pack already
 * has is recognised rather than stored again. `former` lists, for the current hash of each link about to be stored,
 * its former hashes (`formerUrlHashes`). Only the hash is written, and nothing is deleted: when several items are
 * the same link, one takes the hash and the others wait for `runRehash`. Once that has run, this finds nothing.
 */
export async function adoptStoredLinks(
  db: Db,
  packId: string,
  former: ReadonlyMap<string, readonly string[]>,
): Promise<void> {
  if ((await findFormer(db, packId, former)).length === 0) return;
  await db.transaction(async (tx) => {
    // Two sources that give the same links adopt them one after the other: the second then finds them settled. The
    // whole table, as in `runRehash`: a new hash conflicts with every other lock on the item, even the one that
    // marking it read takes. This waits before it holds anything, so it cannot deadlock.
    await tx.execute(sql`lock table items in exclusive mode`);
    await setHashes(tx, await findFormer(tx, packId, former));
  });
}

async function loadItems(db: Db): Promise<RehashItem[]> {
  const rows = await db
    .select({
      id: items.id,
      packId: items.packId,
      sourceId: items.sourceId,
      url: items.url,
      urlHash: items.urlHash,
      title: items.title,
      state: items.state,
      alsoSeenIn: items.alsoSeenIn,
      inboxSince: items.inboxSince,
      // The account of the member may be gone: the source tells it too.
      byHand: sql<boolean>`(${items.addedBy} is not null or ${items.sourceId} = ${items.packId} || ${`/${MANUAL_SOURCE_KEY}`})`,
    })
    .from(items)
    .orderBy(asc(items.id));

  const worked = new Set<number>();
  for (const source of [itemSheets, sheetReviews, articleItems, digestItems]) {
    for (const { itemId } of await db.selectDistinct({ itemId: source.itemId }).from(source)) worked.add(itemId);
  }
  return rows.map(({ byHand, ...row }) => ({
    ...row,
    hasWork: byHand || row.state === "retained" || worked.has(row.id),
  }));
}

/**
 * Compare the stored hashes with those of the current rules, and choose what to do with the links stored more than
 * once. Nothing is written. In a group, the item kept is the one worth the most (`rank`), and the oldest among
 * equals. An item that holds what a member did is never removed: unless it is the one kept, it stays apart, under a
 * hash of its own.
 */
export async function planRehash(db: Db): Promise<RehashPlan> {
  const rows = await loadItems(db);
  const byLink = new Map<string, RehashItem[]>();
  for (const row of rows) {
    const key = `${row.packId} ${urlHash(row.url)}`;
    byLink.set(key, [...(byLink.get(key) ?? []), row]);
  }

  const freed: HashChange[] = [];
  const taken: HashChange[] = [];
  const groups: RehashGroup[] = [];
  for (const same of byLink.values()) {
    const [kept, ...others] = [...same].sort(byWorth);
    const hash = urlHash(kept.url);
    const removed = others.filter((item) => isRemovable(item, kept)).sort((a, b) => a.id - b.id);
    const apart = others.filter((item) => !isRemovable(item, kept));
    for (const item of apart) {
      // The link belongs to the kept item. The hash given instead is always the same, so a second run changes nothing.
      if (item.urlHash === hash) freed.push({ id: item.id, from: hash, to: sha256(`${hash} ${item.id}`) });
    }
    if (kept.urlHash !== hash) taken.push({ id: kept.id, from: kept.urlHash, to: hash });
    if (others.length > 0) groups.push({ kept, removed, apart });
  }
  groups.sort((a, b) => a.kept.id - b.kept.id);
  return { examined: rows.length, hashes: [...freed, ...taken], groups };
}

/** The other sources that gave the link: those of every item merged, each once, without the source of the kept one. */
export function mergedSources({ kept, removed }: RehashGroup): string[] {
  const all = new Set([...kept.alsoSeenIn, ...removed.flatMap((item) => [item.sourceId, ...item.alsoSeenIn])]);
  all.delete(kept.sourceId);
  return [...all];
}

/** For an item to sort, the last time one of the items merged came back to the inbox: a member asked for that time. */
function mergedInboxSince({ kept, removed }: RehashGroup): Date | null {
  if (kept.state !== "new") return kept.inboxSince;
  const dates = [kept, ...removed.filter((item) => item.state === "new")].flatMap((item) => item.inboxSince ?? []);
  return dates.length > 0 ? new Date(Math.max(...dates.map(Number))) : null;
}

/**
 * An item that was drawn in a sample, or rescued from the filter, is so for its link. An item has one line at most:
 * a rescue goes before a mere draw, and the other lines stay for the counts, without their item.
 */
async function moveSample(tx: Db, keptId: number, removedIds: number[]): Promise<void> {
  const lines = await tx
    .update(filterSamples)
    .set({ itemId: null })
    .where(inArray(filterSamples.itemId, [keptId, ...removedIds]))
    .returning({ id: filterSamples.id, rescuedAt: filterSamples.rescuedAt });
  lines.sort((a, b) => a.id - b.id);
  const line = lines.find(({ rescuedAt }) => rescuedAt !== null) ?? lines[0];
  if (line) {
    await tx.update(filterSamples).set({ itemId: keptId }).where(eq(filterSamples.id, line.id));
  }
}

async function writePlan(tx: Db, plan: RehashPlan): Promise<void> {
  for (const group of plan.groups.filter(({ removed }) => removed.length > 0)) {
    const removedIds = group.removed.map((item) => item.id);
    // Who had read one of them has read the link.
    await tx.execute(sql`
      insert into item_reads (item_id, user_id, read_at)
      select ${group.kept.id}::int, user_id, min(read_at) from item_reads
      where ${inArray(sql`item_id`, removedIds)} group by user_id
      on conflict do nothing
    `);
    await tx
      .update(items)
      .set({ alsoSeenIn: mergedSources(group), inboxSince: mergedInboxSince(group) })
      .where(eq(items.id, group.kept.id));
    await moveSample(tx, group.kept.id, removedIds);
    await tx.delete(items).where(inArray(items.id, removedIds));
  }
  await setHashes(tx, plan.hashes);
}

/**
 * Plan, and write the plan when `apply` is set, all of it or none. Returns the plan either way. When it writes, the
 * table of the items is locked from the plan to the end, so that no member and no collection changes an item in
 * between: they wait, and only reading goes on.
 */
export async function runRehash(db: Db, apply: boolean): Promise<RehashPlan> {
  if (!apply) return planRehash(db);
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local lock_timeout = '30s'`);
    await tx.execute(sql`lock table items in exclusive mode`);
    const plan = await planRehash(tx);
    await writePlan(tx, plan);
    return plan;
  });
}

function named(list: RehashItem[]): string {
  return list.map((item) => `#${item.id} ${item.state} (${item.sourceId})`).join(", ");
}

function section(heading: string, column: string, groups: RehashGroup[], others: (group: RehashGroup) => RehashItem[]): string[] {
  const lines = [`${heading} (${groups.length})`];
  if (groups.length === 0) return [...lines, "  none"];
  const shown = groups.slice(0, REPORT_MAX_ROWS);
  lines.push(...table(["kept", column, "title"], shown.map((group) => [named([group.kept]), named(others(group)), shortTitle(group.kept.title)])));
  if (groups.length > shown.length) lines.push(`… and ${groups.length - shown.length} more`);
  return lines;
}

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** The links merged and those left apart as plain text, then one summary line, and how to write after a dry run. */
export function renderRehash(plan: RehashPlan, mode: "dry-run" | "applied"): string {
  const applied = mode === "applied";
  const merged = plan.groups.filter(({ removed }) => removed.length > 0);
  const apart = plan.groups.filter((group) => group.apart.length > 0);
  const removed = merged.reduce((total, group) => total + group.removed.length, 0);
  const lines = [
    ...section("same link, merged", "removed", merged, (group) => group.removed),
    "",
    ...section("same link, left apart: a member worked on each", "left apart", apart, (group) => group.apart),
    "",
    `${count(plan.examined, "item", "items")} examined, ` +
      `${count(plan.hashes.length, "hash", "hashes")} ${applied ? "changed" : "would change"}, ` +
      `${count(removed, "item", "items")} ${applied ? "removed" : "would be removed"}`,
  ];
  if (!applied) lines.push("Nothing was written. To write these changes, run: npm run items:rehash -- --apply");
  return lines.join("\n");
}

export type RehashArgs = { ok: true; apply: boolean } | { ok: false; message: string };

/** Read the arguments given after `npm run items:rehash --`: optionally `--apply`, nothing else. */
export function parseRehashArgs(argv: string[]): RehashArgs {
  const unknown = argv.find((arg) => arg !== "--apply");
  if (unknown !== undefined) return { ok: false, message: `Unexpected argument "${unknown}"` };
  return { ok: true, apply: argv.length > 0 };
}
