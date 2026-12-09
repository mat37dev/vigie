import type { Db } from "@/db/client";
import { user } from "@/db/auth-schema";
import { items, packs, sources, type NewItem, type NewSource } from "@/db/schema";
import { makePack } from "./packs";

/** Inserts a pack with one row per given source (id `<pack>/<key>`); returns the pack id. */
export async function addPack(
  db: Db,
  packId: string,
  feeds: Array<Partial<NewSource> & { key: string }> = [{ key: "feed" }],
): Promise<string> {
  const pack = makePack(packId, []);
  await db.insert(packs).values({ id: packId, config: pack.config });
  for (const feed of feeds) {
    await db.insert(sources).values({
      id: `${packId}/${feed.key}`,
      packId,
      name: `Source ${feed.key}`,
      url: `https://${feed.key}.example.com/feed.xml`,
      type: "rss",
      lang: "en",
      category: "press",
      method: "pull",
      owner: "octocat",
      filter: "terms",
      ...feed,
    });
  }
  return packId;
}

let counter = 0;

/** Inserts an item of `<packId>/<sourceKey>` and returns its id. */
export async function addItem(
  db: Db,
  packId: string,
  overrides: Partial<NewItem> & { sourceKey?: string } = {},
): Promise<number> {
  const { sourceKey = "feed", ...rest } = overrides;
  counter += 1;
  const [row] = await db
    .insert(items)
    .values({
      packId,
      sourceId: `${packId}/${sourceKey}`,
      url: `https://example.com/post-${counter}`,
      urlHash: `hash-${counter}`,
      title: `Post ${counter}`,
      excerpt: "An excerpt",
      lang: "en",
      ...rest,
    })
    .returning({ id: items.id });
  return row.id;
}

/** Inserts a member account (no password) and returns its id. */
export async function addUser(db: Db, id: string): Promise<string> {
  await db.insert(user).values({ id, name: `Member ${id}`, email: `${id}@example.com`, handle: id });
  return id;
}
