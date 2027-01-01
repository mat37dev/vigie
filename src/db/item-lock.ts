import { asc, sql } from "drizzle-orm";
import type { Db } from "./client";
import { items } from "./schema";

/**
 * The order in which a write that touches several items locks them. Two writes that lock the same items in two
 * orders can end up waiting for each other, and Postgres then cancels one of them. It is the order of the hashes
 * and not of the ids because a collection locks the links it stores in the order it inserts them (`buildRows`),
 * and a new link has no id yet. The hashes are lowercase hexadecimal: every collation sorts them like JavaScript.
 *
 * Two kinds of writes need no order: one that skips the locked rows (`tidyItems`) never waits for one, and one that
 * locks the whole table first (`runRehash`, `adoptStoredLinks`) holds nothing while it waits.
 */
export const itemLockOrder = asc(items.urlHash);

/**
 * Locks items for the rest of the transaction, before a write that does not reach them in this order. The lock is the
 * one of an update that changes neither the id nor the hash.
 */
export async function lockItems(tx: Db, itemIds: readonly number[]): Promise<void> {
  await tx
    .select({ id: items.id })
    .from(items)
    // One parameter, however many ids there are.
    .where(sql`${items.id} = any(${`{${itemIds.join(",")}}`}::int[])`)
    .orderBy(itemLockOrder)
    .for("no key update");
}
