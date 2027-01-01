import { and, eq, inArray, isNotNull, isNull, ne, notInArray, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { packs as packsTable, sources as sourcesTable } from "@/db/schema";
import { lockSources } from "@/db/source-lock";
import { MANUAL_SOURCE_KEY, type Pack, showcaseOf, sourceAddress } from "@/packs/schema";

/** The packs a sync archived because their folder is gone, and those it brought back. */
export type SyncResult = { archived: string[]; restored: string[] };

/**
 * Mirror the pack files into the database. A pack absent from `packs` is archived: it keeps its data and its
 * sources are marked removed; it is restored if it comes back. Within a pack, a source missing from its file is
 * marked removed (it keeps its data) and comes back when it returns. A source that comes back, or whose address
 * changed, starts with no failure in a row and no time to wait for, so the next run tries it. The source of the
 * items added by hand is never in a file, so it is left alone. An empty list archives nothing: it is a mistake (a
 * wrong folder), not a wish to retire every pack.
 */
export async function syncPacks(db: Db, packs: Pack[], now: Date): Promise<SyncResult> {
  return db.transaction(async (tx) => {
    // Those already stored, before they are written in the order of the files.
    await lockSources(tx);
    const ids = packs.map((pack) => pack.config.id);
    const restored =
      ids.length === 0
        ? []
        : await tx
            .select({ id: packsTable.id })
            .from(packsTable)
            .where(and(inArray(packsTable.id, ids), isNotNull(packsTable.archivedAt)));

    for (const { config, sources } of packs) {
      await tx
        .insert(packsTable)
        .values({ id: config.id, config, syncedAt: now })
        .onConflictDoUpdate({ target: packsTable.id, set: { config, syncedAt: now, archivedAt: null } });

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
          showcase: showcaseOf(source),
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
            set: {
              ...fields,
              removedAt: null,
              consecutiveFailures: sql`case
                when ${sourcesTable.removedAt} is null and ${sourcesTable.url} = excluded.url then ${sourcesTable.consecutiveFailures}
                else 0
              end`,
              retryAt: sql`case
                when ${sourcesTable.removedAt} is null and ${sourcesTable.url} = excluded.url then ${sourcesTable.retryAt}
                else null
              end`,
            },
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

    if (ids.length === 0) return { archived: [], restored: [] };
    const archived = await tx
      .update(packsTable)
      .set({ archivedAt: now })
      .where(and(isNull(packsTable.archivedAt), notInArray(packsTable.id, ids)))
      .returning({ id: packsTable.id });
    if (archived.length > 0) {
      await tx
        .update(sourcesTable)
        .set({ removedAt: now })
        .where(
          and(
            inArray(sourcesTable.packId, archived.map((pack) => pack.id)),
            isNull(sourcesTable.removedAt),
            ne(sourcesTable.key, MANUAL_SOURCE_KEY),
          ),
        );
    }
    return {
      archived: archived.map((pack) => pack.id).sort(),
      restored: restored.map((pack) => pack.id).sort(),
    };
  });
}
