import { asc, sql } from "drizzle-orm";
import type { Db } from "./client";
import { items } from "./schema";

/**
 * The order in which a write that touches several items locks them. Two writes that lock the same items in two
 * orders can end up waiting for each other, and Postgres then cancels one of them. It is the order of the hashes
 * and not of the ids because a collection locks the links it stores in the order it inserts them (`buildRows`),
 * and a new link has no id yet. The hashes are lowercase hexadecimal: every collation sorts them like JavaScript.
 *
 * A write that skips the locked rows (`tidyItems`) never waits for one, so it needs no order.
 */
export const itemLockOrder = asc(items.urlHash);

/**
 * Locks items for the rest of the transaction, before a write that does not control the order in which it reaches
 * them. `update` is for a write that changes the hash or deletes the item.
 */
export async function lockItems(tx: Db, itemIds: readonly number[], strength: "no key update" | "update"): Promise<void> {
  await tx
    .select({ id: items.id })
    .from(items)
    // One parameter, however many ids there are.
    .where(sql`${items.id} = any(${`{${itemIds.join(",")}}`}::int[])`)
    .orderBy(itemLockOrder)
    .for(strength);
}
