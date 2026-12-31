import { and, eq } from "drizzle-orm";
import { addSourceStats, storeItems } from "@/collect/run";
import { matchItem } from "@/collect/filter";
import { itemFormat } from "@/collect/format";
import { canonicalUrl, formerUrlHashes, urlHash } from "@/collect/normalize";
import { adoptStoredLinks } from "@/collect/rehash";
import type { Db } from "@/db/client";
import { itemReads, items, packs, sources, type ItemState, type NewItem } from "@/db/schema";
import { MANUAL_SOURCE_KEY, type PackConfig } from "@/packs/schema";
import type { ManualInput } from "./input";

/** The id of a pack's source for the items added by hand. */
export function manualSourceId(packId: string): string {
  return `${packId}/${MANUAL_SOURCE_KEY}`;
}

export type AddManualResult =
  /** A new item, in the inbox. */
  | { status: "added"; itemId: number }
  /** The address was stored as filtered: the item is now new, as when a feed gives it as passing. */
  | { status: "promoted"; itemId: number }
  /** The address was stored as expired, left unsorted for too long: the item is new again, on top of the inbox. */
  | { status: "revived"; itemId: number }
  /** The address is already stored in the pack, in this state; the item was not changed. */
  | { status: "duplicate"; itemId: number; state: ItemState }
  /** The pack does not exist (any more). */
  | { status: "unknown_pack" };

/**
 * Creates the pack's source for the items added by hand, once. It is not in the pack files: the collector
 * neither fetches it nor marks it removed. Its owner is the empty string, which matches no member, so its
 * items are nobody's in "My sources". Its language is the one of the first item added; each item keeps its own.
 */
async function ensureManualSource(db: Db, packId: string, lang: ManualInput["lang"], now: Date): Promise<string> {
  const id = manualSourceId(packId);
  await db
    .insert(sources)
    .values({
      id,
      packId,
      key: MANUAL_SOURCE_KEY,
      // The interface shows its own words for this source; the stored name is for the database only.
      name: "Manual",
      url: "",
      type: "manual",
      lang,
      category: "search",
      method: "pull",
      owner: "",
      filter: "all",
      firstSeenAt: now,
    })
    .onConflictDoNothing();
  return id;
}

/**
 * Adds an item by hand to a pack, as `new`, under the pack's manual source, recording the source name typed by
 * the member and who added it. The address goes through the collector's rules: its canonical form is compared
 * with the items of the pack, an address stored as filtered or expired is brought into the inbox, any other one is
 * refused.
 * The axes are the one chosen, else those the pack keywords find in the title. The day's statistics of the
 * manual source count the item as new.
 */
export async function addManualItem(
  db: Db,
  input: ManualInput,
  context: { userId: string; now: Date },
): Promise<AddManualResult> {
  const url = canonicalUrl(input.url);
  if (url === null) {
    throw new Error("the address was not validated");
  }
  const hash = urlHash(url);
  const { userId, now } = context;

  await adoptStoredLinks(db, input.pack, new Map([[hash, formerUrlHashes(input.url)]]));
  return db.transaction(async (tx) => {
    const [pack] = await tx.select({ config: packs.config }).from(packs).where(eq(packs.id, input.pack));
    if (!pack) {
      return { status: "unknown_pack" } as const;
    }
    const existing = await findItem(tx, input.pack, hash);
    if (existing && existing.state !== "filtered" && existing.state !== "expired") {
      return { status: "duplicate", itemId: existing.id, state: existing.state } as const;
    }

    const sourceId = await ensureManualSource(tx, input.pack, input.lang, now);
    const row: NewItem = {
      packId: input.pack,
      sourceId,
      url,
      urlHash: hash,
      title: input.title,
      excerpt: "",
      lang: input.lang,
      publishedAt: null,
      collectedAt: now,
      state: "new",
      axes: input.axis === null ? keywordAxes(input.title, pack.config) : [input.axis],
      sourceLabel: input.sourceLabel,
      addedBy: userId,
      format: itemFormat(url),
    };
    const [written] = await storeItems(tx, [row], { revive: true });
    if (written === undefined || written.outcome === "sighted") {
      // Stored by a collection that ran meanwhile, or brought back by another member.
      const current = await findItem(tx, input.pack, hash);
      if (!current) {
        throw new Error("the conflicting item was not found");
      }
      return { status: "duplicate", itemId: current.id, state: current.state } as const;
    }
    await addSourceStats(tx, sourceId, now, { newCount: 1, filteredCount: 0, duplicateCount: 0 });
    if (existing?.state === "expired") {
      // Someone may have read it before it expired: it comes back as any new item, unread.
      await tx.delete(itemReads).where(eq(itemReads.itemId, written.id));
      return { status: "revived", itemId: written.id } as const;
    }
    return { status: existing ? "promoted" : "added", itemId: written.id } as const;
  });
}

function keywordAxes(title: string, config: PackConfig): string[] {
  return matchItem({ title, excerpt: "" }, config, "all").axes;
}

async function findItem(db: Db, packId: string, hash: string): Promise<{ id: number; state: ItemState } | undefined> {
  const [row] = await db
    .select({ id: items.id, state: items.state })
    .from(items)
    .where(and(eq(items.packId, packId), eq(items.urlHash, hash)));
  return row;
}
