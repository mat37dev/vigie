import { asc, eq } from "drizzle-orm";
import type { Db } from "./client";
import { sources } from "./schema";

/**
 * Locks the sources of a pack, or all of them, for the rest of the transaction, always in the order of their ids.
 * A write that touches several sources starts with it: two of them that each followed an order of their own could
 * end up waiting for each other, and Postgres then cancels one. The lock is the one of an update that keeps the id,
 * so items can still be stored under these sources.
 *
 * A write that locks items too takes those first (`lockItems`), as a collection does.
 */
export async function lockSources(tx: Db, packId?: string): Promise<void> {
  await tx
    .select({ id: sources.id })
    .from(sources)
    .where(packId === undefined ? undefined : eq(sources.packId, packId))
    .orderBy(asc(sources.id))
    .for("no key update");
}
