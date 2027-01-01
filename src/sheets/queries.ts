import { and, eq, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { lockItems } from "@/db/item-lock";
import { alsoSeenInNames, sourceName } from "@/inbox/queries";
import { items, itemSheets, packs, sources, type ItemSheet, type ItemState } from "@/db/schema";
import { type Conflict, describeConflict, type Editor, overwrites } from "@/drafts/conflict";
import { versionOf } from "@/drafts/version";
import type { PackConfig } from "@/packs/schema";
import { type SheetFormValues, sheetFormFromSheet } from "./form";
import type { SheetInput } from "./input";

/** An item as the sheet page shows it, with its source and the configuration of its pack. */
export type SheetItem = {
  id: number;
  title: string;
  url: string;
  excerpt: string;
  publishedAt: Date | null;
  collectedAt: Date;
  state: ItemState;
  axes: string[];
  sourceName: string;
  /** The names of the other sources of the pack that brought the same link. */
  alsoSeenIn: string[];
  packConfig: PackConfig;
};

/** The item of a sheet page, whatever its state; null when it does not exist. */
export async function getSheetItem(db: Db, itemId: number): Promise<SheetItem | null> {
  const [row] = await db
    .select({
      id: items.id,
      title: items.title,
      url: items.url,
      excerpt: items.excerpt,
      publishedAt: items.publishedAt,
      collectedAt: items.collectedAt,
      state: items.state,
      axes: items.axes,
      sourceName: sourceName(),
      alsoSeenIn: alsoSeenInNames(),
      packConfig: packs.config,
    })
    .from(items)
    .innerJoin(sources, eq(items.sourceId, sources.id))
    .innerJoin(packs, eq(items.packId, packs.id))
    .where(eq(items.id, itemId));
  return row ?? null;
}

/** The sheet of an item, kept or not, to fill the form; null when the item has none. */
export async function getSheet(db: Db, itemId: number): Promise<ItemSheet | null> {
  const [row] = await db.select().from(itemSheets).where(eq(itemSheets.itemId, itemId));
  return row ?? null;
}

/** The axis ids of the item's pack, which a sheet must pick from; null when the item does not exist. */
export async function packAxesOfItem(db: Db, itemId: number): Promise<string[] | null> {
  const [row] = await db
    .select({ config: packs.config })
    .from(items)
    .innerJoin(packs, eq(items.packId, packs.id))
    .where(eq(items.id, itemId));
  return row ? row.config.axes.map((axis) => axis.id) : null;
}

/** False: nothing was written, since the item is not in the expected state. */
export type SheetChange = boolean | Conflict<SheetFormValues>;

/**
 * Locks an item and its sheet, in that order like every write that takes both (`item-lock.ts`), and looks for a
 * version of the sheet that `sheet` would overwrite without its author having seen it. The item is locked even
 * without a sheet, so two members who write its first one at the same time are applied one after the other.
 */
async function lockSheet(tx: Db, itemId: number, sheet: SheetInput, editor: Editor) {
  await lockItems(tx, [itemId]);
  const [item] = await tx.select({ state: items.state }).from(items).where(eq(items.id, itemId));
  const [stored] = await tx.select().from(itemSheets).where(eq(itemSheets.itemId, itemId)).for("update");
  if (!item || !stored) {
    return { state: item?.state ?? null, conflict: null };
  }
  const saved = sheetFormFromSheet(stored);
  const version = versionOf(saved, false);
  const same = version === versionOf(sheetFormFromSheet(sheet), false);
  const conflict =
    !same && overwrites(editor, { version, updatedBy: stored.updatedBy })
      ? await describeConflict(tx, { ...stored, version, published: false, saved })
      : null;
  return { state: item.state, conflict };
}

/**
 * Keeps a new item: it becomes `retained`, recording who and when, and its sheet is written, in one
 * transaction. A sheet left by an earlier keep is overwritten, keeping its author and creation date. False,
 * with nothing written, when the item is not new; a conflict when another member wrote a sheet that `editor` has not
 * seen, whether the item is still new or they have just kept it.
 *
 * When a discard runs at the same time, the lock of the item makes one of the two wait, and the loser then finds the
 * item no longer new.
 */
export async function keepItem(db: Db, itemId: number, sheet: SheetInput, editor: Editor): Promise<SheetChange> {
  return db.transaction(async (tx) => {
    const { state, conflict } = await lockSheet(tx, itemId, sheet, editor);
    if (conflict && (state === "new" || state === "retained")) {
      return conflict;
    }
    if (state !== "new") {
      return false;
    }
    await tx
      .update(items)
      .set({ state: "retained", decidedBy: editor.userId, decidedAt: sql`now()` })
      .where(eq(items.id, itemId));
    await tx
      .insert(itemSheets)
      .values({ itemId, ...sheet, authorId: editor.userId, updatedBy: editor.userId })
      .onConflictDoUpdate({ target: itemSheets.itemId, set: { ...sheet, updatedAt: sql`now()`, updatedBy: editor.userId } });
    return true;
  });
}

/**
 * Rewrites the sheet of a retained item. False when the item is not retained or has no sheet; a conflict when another
 * member saved a version that `editor` has not seen.
 */
export async function editSheet(db: Db, itemId: number, sheet: SheetInput, editor: Editor): Promise<SheetChange> {
  return db.transaction(async (tx) => {
    const { state, conflict } = await lockSheet(tx, itemId, sheet, editor);
    if (state !== "retained") {
      return false;
    }
    if (conflict) {
      return conflict;
    }
    const changed = await tx
      .update(itemSheets)
      .set({ ...sheet, updatedAt: sql`now()`, updatedBy: editor.userId })
      .where(eq(itemSheets.itemId, itemId))
      .returning({ itemId: itemSheets.itemId });
    return changed.length > 0;
  });
}

/**
 * Puts a retained item back in the inbox, clears who and when, and starts its wait there again, however old it is.
 * Its sheet stays, so keeping the item again starts from it. False when the item is not retained.
 */
export async function returnToInbox(db: Db, itemId: number): Promise<boolean> {
  const changed = await db
    .update(items)
    .set({ state: "new", decidedBy: null, decidedAt: null, inboxSince: sql`now()` })
    .where(and(eq(items.id, itemId), eq(items.state, "retained")))
    .returning({ id: items.id });
  return changed.length > 0;
}
