import { and, eq, isNull, ne, notInArray, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { packs as packsTable, sources as sourcesTable } from "@/db/schema";
import { MANUAL_SOURCE_KEY, type Pack, sourceAddress } from "@/packs/schema";

/**
 * Mirror the pack files into the database. Packs absent from `packs` are left untouched; within a given
 * pack, a source missing from its file is marked removed (it keeps its data) and comes back when it returns.
 * The source of the items added by hand is never in a file, so it is left alone.
 */
export async function syncPacks(db: Db, packs: Pack[], now: Date): Promise<void> {
  await db.transaction(async (tx) => {
    for (const { config, sources } of packs) {
      await tx
        .insert(packsTable)
        .values({ id: config.id, config, syncedAt: now })
        .onConflictDoUpdate({ target: packsTable.id, set: { config, syncedAt: now } });

      for (const source of sources) {
        const fields = {
          name: source.name,
          url: sourceAddress(source),
          type: source.type,
          lang: source.lang,
          category: source.category,
          method: source.method,
          owner: source.owner,
          filter: source.filter,
        };
        await tx
          .insert(sourcesTable)
          .values({
            id: `${config.id}/${source.id}`,
            packId: config.id,
            key: source.id,
            ...fields,
            firstSeenAt: now,
          })
          .onConflictDoUpdate({
            target: sourcesTable.id,
            set: { ...fields, removedAt: null },
          });
      }

      const keys = sources.map((source) => source.id);
      await tx
        .update(sourcesTable)
        .set({ removedAt: now })
        .where(
          and(
            eq(sourcesTable.packId, config.id),
            isNull(sourcesTable.removedAt),
            ne(sourcesTable.key, MANUAL_SOURCE_KEY),
            keys.length > 0 ? notInArray(sourcesTable.key, keys) : sql`true`,
          ),
        );
    }
  });
}
