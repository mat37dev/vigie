import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { items, packs, sources, type NewItem } from "@/db/schema";
import type { PackConfig } from "@/packs/schema";
import { closeTestDb, createMigratedDb, createTestDb } from "../helpers/db";

function packConfig(id: string): PackConfig {
  return {
    id,
    name: { fr: id, en: id },
    description: { fr: "Un pack", en: "A pack" },
    terms: ["term"],
    axes: [],
    tags: [],
  };
}

async function addPack(db: Db, id: string): Promise<void> {
  await db.insert(packs).values({ id, config: packConfig(id) });
  await db.insert(sources).values({
    id: `${id}/feed`,
    packId: id,
    key: "feed",
    name: "Feed",
    url: "https://example.com/feed.xml",
    type: "rss",
    lang: "en",
    category: "press",
    method: "pull",
    owner: "octocat",
    filter: "terms",
  });
}

function item(packId: string, urlHash: string): NewItem {
  return {
    packId,
    sourceId: `${packId}/feed`,
    url: `https://example.com/${urlHash}`,
    urlHash,
    title: "A title",
    excerpt: "A short excerpt",
    lang: "en",
    state: "new",
  };
}

/** Postgres error code of a rejected query (Drizzle wraps the driver error as `cause`). */
async function pgErrorCode(query: PromiseLike<unknown>): Promise<string | undefined> {
  try {
    await query;
  } catch (error) {
    return ((error as { cause?: { code?: string } }).cause ?? (error as { code?: string })).code;
  }
  return undefined;
}

describe("database schema", () => {
  let db: Db;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await closeTestDb(db);
  });

  it("migrations apply on an empty database", async () => {
    // Built from scratch, not cloned: this is the test that runs the migration files themselves.
    const empty = await createMigratedDb();
    let result: { rows: { table_name: string }[] };
    try {
      // Both drivers return `{ rows }`; the shared `Db` type leaves the result untyped.
      result = (await empty.execute(
        sql`select table_name from information_schema.tables where table_schema = 'public' order by table_name`,
      )) as typeof result;
    } finally {
      await closeTestDb(empty);
    }
    const names = result.rows.map((row) => row.table_name);
    expect(names).toEqual(
      expect.arrayContaining(["collect_runs", "item_sheets", "items", "packs", "source_stats", "sources"]),
    );
  });

  it("two items with the same pack and url_hash are rejected", async () => {
    await addPack(db, "salesforce");
    await db.insert(items).values(item("salesforce", "hash-1"));

    const code = await pgErrorCode(db.insert(items).values(item("salesforce", "hash-1")));
    expect(code).toBe("23505");
  });

  it("the same url_hash in two packs is accepted", async () => {
    await addPack(db, "salesforce");
    await addPack(db, "other");
    await db.insert(items).values(item("salesforce", "hash-1"));
    await db.insert(items).values(item("other", "hash-1"));

    const rows = await db.select().from(items);
    expect(rows).toHaveLength(2);
  });

  it("default values: a new item has axes [], no other source and no decision", async () => {
    await addPack(db, "salesforce");
    await db.insert(items).values(item("salesforce", "hash-1"));

    const [row] = await db.select().from(items);
    expect(row.axes).toEqual([]);
    expect(row.alsoSeenIn).toEqual([]);
    expect(row.decidedBy).toBeNull();
    expect(row.decidedAt).toBeNull();
    expect(row.publishedAt).toBeNull();
    expect(row.collectedAt).toBeInstanceOf(Date);
  });

  it("an item with an unknown state is rejected", async () => {
    await addPack(db, "salesforce");

    const code = await pgErrorCode(
      db.execute(sql`
        insert into items (pack_id, source_id, url, url_hash, title, excerpt, lang, state)
        values ('salesforce', 'salesforce/feed', 'https://example.com/x', 'hash-x', 'T', 'E', 'en', 'bogus')
      `),
    );
    expect(code).toBe("23514");
  });

  it("a sheet with an unknown impact or summary language is rejected", async () => {
    await addPack(db, "salesforce");
    const [{ id }] = await db.insert(items).values(item("salesforce", "hash-1")).returning({ id: items.id });

    const insert = (impact: string, lang: string) =>
      db.execute(sql`
        insert into item_sheets (item_id, summary, summary_lang, author_identity, intention, freshness, evidence,
          cross_checked, relevance, impact, impact_note, axis)
        values (${id}, 'S', ${lang}, true, false, false, false, false, false, ${impact}, 'N', 'axis')
      `);
    expect(await pgErrorCode(insert("huge", "en"))).toBe("23514");
    expect(await pgErrorCode(insert("low", "de"))).toBe("23514");
    expect(await pgErrorCode(insert("low", "en"))).toBeUndefined();
  });
});
