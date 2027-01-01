import { drizzle } from "drizzle-orm/node-postgres";
import { asc, eq, like, sql } from "drizzle-orm";
import { fileURLToPath } from "node:url";
import { Client, Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { RawEntry } from "@/collect/connectors";
import { urlHash } from "@/collect/normalize";
import { applyRefilter, type RefilterChange } from "@/collect/refilter";
import { adoptStoredLinks, runRehash } from "@/collect/rehash";
import { runCollect } from "@/collect/run";
import { syncPacks } from "@/collect/sync";
import { FILTERED_RETENTION_DAYS, tidyItems } from "@/collect/tidy";
import type { Db } from "@/db/client";
import { runMigrations } from "@/db/migrate";
import * as schema from "@/db/schema";
import { itemReads, items, readBatches, sources } from "@/db/schema";
import { discardItems, markRead, markShownRead, setDiscardReason, undoDiscard, undoReadBatch } from "@/inbox/queries";
import { addPack, addUser } from "../helpers/inbox";
import { makePack, makeSource } from "../helpers/packs";

/*
 * Two writes that touch the same rows at the same moment must lock them in the same order, or each may end up
 * waiting for the other: Postgres then cancels one of them. The in-memory database of the other tests has a
 * single connection and cannot show it, so these run on a real server, in a database of their own that is created
 * here and dropped at the end.
 */

const ROUNDS = 20;
const LINKS = 40;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Dropping a database waits until the server has written everything to disk: long on a busy machine. */
const DATABASE_TIMEOUT = 180_000;

const server = process.env.TEST_DATABASE_URL;
const database = `vigie_test_${process.pid}_${Date.now()}`;

let pool: Pool;
let db: Db;

async function onServer(statement: string): Promise<void> {
  const client = new Client({ connectionString: server });
  await client.connect();
  try {
    await client.query(statement);
  } finally {
    await client.end();
  }
}

beforeAll(async () => {
  if (!server) {
    throw new Error("Set TEST_DATABASE_URL to a throwaway Postgres server (see CONTRIBUTING.md)");
  }
  await onServer(`create database ${database}`);
  // A deadlock is reported after this delay, one second by default.
  await onServer(`alter database ${database} set deadlock_timeout = '50ms'`);
  const url = new URL(server);
  url.pathname = `/${database}`;
  await runMigrations(url.href, fileURLToPath(new URL("../../drizzle", import.meta.url)));
  pool = new Pool({ connectionString: url.href });
  db = drizzle(pool, { schema });
  await addPack(db, "sf", [{ key: "a" }, { key: "b" }]);
  await addUser(db, "ada");
  await addUser(db, "bob");
}, DATABASE_TIMEOUT);

afterAll(async () => {
  await pool?.end();
  if (server) await onServer(`drop database if exists ${database}`);
}, DATABASE_TIMEOUT);

beforeEach(async () => {
  await db.delete(items);
});

const links = Array.from({ length: LINKS }, (_, index) => `https://example.com/post-${index}`);

/**
 * Stores the links as items of the first source, the one with the highest hash first: the order of the ids is then
 * the reverse of the order of the hashes, and two writes that do not agree on the order meet head-on.
 */
async function storeLinks(overrides: Partial<schema.NewItem> = {}, hashOf: (url: string) => string = urlHash): Promise<number[]> {
  await db.delete(items);
  const rows = links
    .map((url) => ({
      packId: "sf",
      sourceId: "sf/a",
      url,
      urlHash: hashOf(url),
      title: "A post about lwc",
      excerpt: "An excerpt",
      lang: "en" as const,
      ...overrides,
    }))
    .sort((a, b) => (a.urlHash < b.urlHash ? 1 : -1));
  await db.insert(items).values(rows);
  return (await db.select({ id: items.id }).from(items).orderBy(asc(items.id))).map((row) => row.id);
}

/** A collection where the second source gives all the links. A source that fails is reported, not thrown. */
async function collect(): Promise<void> {
  const now = new Date();
  const entries: RawEntry[] = links.map((url) => ({ url, title: "A post about lwc", excerpt: "", publishedAt: now }));
  const report = await runCollect(db, [makePack("sf", [makeSource("b")])], {
    connectors: { rss: async () => ({ entries, dropped: 0 }) },
    fetch,
    now: () => now,
  });
  expect(report.sources.map((source) => source.error ?? source.status)).toEqual(["ok"]);
}

/**
 * Runs the two writes at the same moment: another connection holds one row of `held`, at random, until each of them
 * has either finished or is waiting for a lock. `flip` starts the second one first.
 */
async function together(
  first: () => Promise<unknown>,
  second: () => Promise<unknown>,
  flip: boolean,
  held: "items" | "sources" | "item_reads" = "items",
): Promise<void> {
  const gate = await pool.connect();
  const running: Promise<unknown>[] = [];
  let settled = 0;
  const start = async (write: () => Promise<unknown>) => {
    const run = write().finally(() => (settled += 1));
    // Looked at below; until then a failure is not an unhandled one.
    run.catch(() => {});
    running.push(run);
    for (;;) {
      const { rows } = await pool.query<{ waiting: number }>(
        "select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'",
      );
      if (settled + rows[0].waiting >= running.length) return;
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
  };
  try {
    await gate.query("begin");
    await gate.query(`select from ${held} order by random() limit 1 for update`);
    for (const write of flip ? [second, first] : [first, second]) await start(write);
  } finally {
    await gate.query("rollback");
    gate.release();
  }
  const outcomes = await Promise.allSettled(running);
  const failure = outcomes.find((outcome) => outcome.status === "rejected");
  if (failure) throw failure.reason;
}

async function rounds(play: (flip: boolean) => Promise<void>): Promise<void> {
  for (let round = 0; round < ROUNDS; round += 1) await play(round % 2 === 1);
}

async function countWhere(condition: ReturnType<typeof sql>): Promise<number> {
  return db.$count(items, condition);
}

const byAda = { packId: "sf", userId: "ada" };

async function discardAll(ids: number[]): Promise<number> {
  await discardItems(db, ids, byAda);
  const [row] = await db
    .select({ id: sql<number>`(extract(epoch from ${items.decidedAt}) * 1000000)::bigint`.mapWith(Number) })
    .from(items)
    .where(eq(items.decidedBy, "ada"))
    .limit(1);
  return row.id;
}

/** The terms of the pack let every item stay and give it another axis; every other item comes in a second list. */
function refilter(ids: number[]): Promise<void> {
  const changes = ids.map(
    (id): RefilterChange => ({ id, sourceId: "sf/a", title: "", from: "new", to: "new", axesBefore: [], axesAfter: ["data"], terms: ["lwc"] }),
  );
  return applyRefilter(db, {
    packId: "sf",
    examined: ids.length,
    becomeNew: [],
    setAside: [],
    axesChanged: changes.filter((_, index) => index % 2 === 1),
    termsChanged: changes.filter((_, index) => index % 2 === 0),
  });
}

const formerHash = (url: string) => urlHash(`${url}?former`);

/** The first item a collection finds under a former hash gives all of them their current one. */
function adopt(): Promise<void> {
  return adoptStoredLinks(db, "sf", new Map(links.map((url) => [urlHash(url), [formerHash(url)]])));
}

const feeds = Array.from({ length: 12 }, (_, index) => makeSource(`feed-${index}`));

/** Gives the pack more sources, stored in the reverse of the order of its file, which the synchronisation follows. */
async function storeFeeds(): Promise<void> {
  await db.delete(sources).where(like(sources.key, "feed-%"));
  await db.insert(sources).values(
    feeds.toReversed().map(({ id, ...feed }) => ({ ...feed, id: `sf/${id}`, packId: "sf", key: id, readingKey: "read" })),
  );
}

/**
 * Stores each link twice, under its current hash and under a former one that `items:rehash` merges into it. Ada has
 * read the second of each: the merge marks the first read for her. Returns the ids of the first ones.
 */
async function storeTwice(): Promise<number[]> {
  const ids = await storeLinks();
  const again = await db
    .insert(items)
    .values(
      links.map((url) => ({
        packId: "sf",
        sourceId: "sf/b",
        url,
        urlHash: formerHash(url),
        title: "A post about lwc",
        excerpt: "An excerpt",
        lang: "en" as const,
      })),
    )
    .returning({ id: items.id });
  await db.insert(itemReads).values(again.map(({ id }) => ({ itemId: id, userId: "ada" })));
  return ids;
}

describe("writes that touch the same rows at the same moment", () => {
  it("a bulk discard and a collection", async () => {
    await rounds(async (flip) => {
      const ids = await storeLinks();
      await together(() => discardItems(db, ids, byAda), collect, flip);
      expect(await countWhere(sql`state = 'discarded' and also_seen_in = array['sf/b']`)).toBe(LINKS);
    });
  });

  it("the undo of a bulk discard and a collection", async () => {
    await rounds(async (flip) => {
      const discard = await discardAll(await storeLinks());
      await together(() => undoDiscard(db, discard, "ada"), collect, flip);
      expect(await countWhere(sql`state = 'new' and also_seen_in = array['sf/b']`)).toBe(LINKS);
    });
  });

  it("the reason of a bulk discard and a collection", async () => {
    await rounds(async (flip) => {
      const discard = await discardAll(await storeLinks());
      await together(() => setDiscardReason(db, discard, "ada", "shallow"), collect, flip);
      expect(await countWhere(sql`discard_reason = 'shallow' and also_seen_in = array['sf/b']`)).toBe(LINKS);
    });
  });

  it("the bulk discards of two members", async () => {
    await rounds(async (flip) => {
      const ids = await storeLinks();
      await together(() => discardItems(db, ids, byAda), () => discardItems(db, ids, { packId: "sf", userId: "bob" }), flip);
      expect(await countWhere(sql`state = 'discarded'`)).toBe(LINKS);
    });
  });

  it("the purge of the items set aside and a collection that gives them again", async () => {
    const collectedAt = new Date(Date.now() - (FILTERED_RETENTION_DAYS + 1) * DAY_MS);
    await rounds(async (flip) => {
      await storeLinks({ state: "filtered", collectedAt });
      await together(() => tidyItems(db, new Date()), collect, flip);
      // Purged then stored again, or let in by the collection before the purge: every link is there, to sort.
      expect(await countWhere(sql`state = 'new'`)).toBe(LINKS);
    });
  });

  it("the new terms of a pack and a collection", async () => {
    await rounds(async (flip) => {
      const ids = await storeLinks();
      await together(() => refilter(ids), collect, flip);
      expect(await countWhere(sql`axes = array['data'] and also_seen_in = array['sf/b']`)).toBe(LINKS);
    });
  });

  it("the new terms of a pack and a bulk discard", async () => {
    await rounds(async (flip) => {
      const ids = await storeLinks();
      await together(() => refilter(ids), () => discardItems(db, ids, byAda), flip);
      expect(await countWhere(sql`state = 'discarded'`)).toBe(LINKS);
    });
  });

  it("the new hashes of stored links and a bulk discard", async () => {
    await rounds(async (flip) => {
      const ids = await storeLinks({}, formerHash);
      await together(adopt, () => discardItems(db, ids, byAda), flip);
      expect(await countWhere(sql`state = 'discarded'`)).toBe(LINKS);
      const hashes = await db.select({ urlHash: items.urlHash }).from(items);
      expect(new Set(hashes.map((row) => row.urlHash))).toEqual(new Set(links.map(urlHash)));
    });
  });

  it("the new hashes of stored links and a page marked read", async () => {
    await rounds(async (flip) => {
      const ids = await storeLinks({}, formerHash);
      await together(adopt, async () => expect(await markShownRead(db, ids, byAda)).toHaveLength(LINKS), flip);
      const hashes = await db.select({ urlHash: items.urlHash }).from(items);
      expect(new Set(hashes.map((row) => row.urlHash))).toEqual(new Set(links.map(urlHash)));
    });
  });

  it("a bulk discard and a page marked read by another member", async () => {
    await rounds(async (flip) => {
      const ids = await storeLinks();
      await together(() => discardItems(db, ids, byAda), () => markShownRead(db, ids, { packId: "sf", userId: "bob" }), flip);
      expect(await countWhere(sql`state = 'discarded'`)).toBe(LINKS);
    });
  });

  it("the new terms of a pack and the synchronisation of its sources", async () => {
    const pack = makePack("sf", [...feeds, makeSource("a"), makeSource("b")]);
    await rounds(async (flip) => {
      const ids = await storeLinks();
      await storeFeeds();
      await together(() => refilter(ids), () => syncPacks(db, [pack], new Date()), flip, "sources");
      expect(await countWhere(sql`axes = array['data']`)).toBe(LINKS);
      expect(await db.$count(sources, sql`reading_key is null and removed_at is null and key like 'feed-%'`)).toBe(feeds.length);
    });
  });

  it("the merge of links stored twice and a page marked read", async () => {
    await rounds(async (flip) => {
      const ids = await storeTwice();
      await together(() => runRehash(db, true), () => markShownRead(db, ids, byAda), flip);
      expect(await db.$count(items)).toBe(LINKS);
      expect(await db.$count(itemReads, eq(itemReads.userId, "ada"))).toBe(LINKS);
    });
  });

  it("the merge of links stored twice and an item marked read", async () => {
    await rounds(async (flip) => {
      const ids = await storeTwice();
      await together(() => runRehash(db, true), () => markRead(db, ids[0], "ada"), flip);
      expect(await db.$count(items)).toBe(LINKS);
      expect(await db.$count(itemReads, eq(itemReads.userId, "ada"))).toBe(LINKS);
    });
  });

  it("the merge of links stored twice and the undo of a page marked read", async () => {
    await rounds(async (flip) => {
      await storeTwice();
      const itemIds = (await db.select({ id: items.id }).from(items).orderBy(asc(items.id))).map((row) => row.id);
      // The page held both items of each link: the undo deletes what the merge writes, and what it removes.
      await db.delete(itemReads);
      await db.insert(itemReads).values(itemIds.map((itemId) => ({ itemId, userId: "ada" })));
      const [batch] = await db.insert(readBatches).values({ ...byAda, itemIds }).returning({ id: readBatches.id });
      await together(() => runRehash(db, true), () => undoReadBatch(db, batch.id, "ada"), flip, "item_reads");
      expect(await db.$count(items)).toBe(LINKS);
      expect(await db.$count(itemReads)).toBe(0);
    });
  });
});
