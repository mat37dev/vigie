import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { sources } from "@/db/schema";
import { listShowcase, SHOWCASE_PAGE_SIZE } from "@/public/showcase";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack } from "../helpers/inbox";

const PACK = "salesforce";
const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date(Date.UTC(2026, 11, 15, 12, 0, 0));
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY);
const EXCERPT = "PRIVATE-EXCERPT-9c1d: the feed's own words";

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  await addPack(db, PACK, [
    { key: "blog", category: "official", showcase: true, name: "Official blog" },
    { key: "press", category: "press", showcase: false, name: "Some press" },
    { key: "gone", category: "official", showcase: true, removedAt: daysAgo(1) },
  ]);
  await addPack(db, "other", [{ key: "blog", category: "official", showcase: true }]);
});

afterEach(async () => {
  await closeTestDb(db);
});

function add(overrides: Parameters<typeof addItem>[2] = {}, pack = PACK) {
  return addItem(db, pack, { sourceKey: "blog", excerpt: EXCERPT, ...overrides });
}

const ids = (result: { items: Array<{ id: number }> }) => result.items.map((item) => item.id);

describe("listShowcase", () => {
  it("lists the new and kept items of the showcase sources, newest first", async () => {
    const older = await add({ publishedAt: daysAgo(3) });
    const newer = await add({ publishedAt: daysAgo(1) });
    // No publication date: the collection date stands in.
    const undated = await add({ publishedAt: null, collectedAt: daysAgo(2) });
    const kept = await add({ publishedAt: daysAgo(4), state: "retained", decidedAt: daysAgo(1) });

    const result = await listShowcase(db, { packId: PACK, page: 1 });

    expect(ids(result)).toEqual([newer, undated, older, kept]);
    expect(result.total).toBe(4);
    expect(result.items.find((item) => item.id === kept)?.kept).toBe(true);
    expect(result.items.find((item) => item.id === newer)?.kept).toBe(false);
  });

  it("keeps an item that expired in the inbox, unmarked: nobody judged it", async () => {
    const id = await add({ state: "expired", excerpt: "", publishedAt: daysAgo(70), decidedAt: daysAgo(1) });

    const { items, total } = await listShowcase(db, { packId: PACK, page: 1 });

    expect(items).toMatchObject([{ id, kept: false }]);
    expect(total).toBe(1);
  });

  it("leaves out filtered and discarded items, other sources, removed sources and other packs", async () => {
    const shown = await add({ publishedAt: daysAgo(1) });
    await add({ state: "filtered" });
    await add({ state: "discarded", decidedAt: daysAgo(1) });
    await add({ sourceKey: "press" });
    await add({ sourceKey: "gone" });
    await add({}, "other");

    expect(ids(await listShowcase(db, { packId: PACK, page: 1 }))).toEqual([shown]);
  });

  it("follows a source taken out of the feed", async () => {
    await add();
    await db.update(sources).set({ showcase: false }).where(eq(sources.id, `${PACK}/blog`));

    expect((await listShowcase(db, { packId: PACK, page: 1 })).items).toEqual([]);
  });

  it("gives the public fields only, never the excerpt", async () => {
    const id = await add({
      title: "A release",
      url: "https://example.com/release",
      publishedAt: daysAgo(1),
      axes: ["components"],
      format: "video",
    });

    const result = await listShowcase(db, { packId: PACK, page: 1 });

    expect(result.items[0]).toEqual({
      id,
      title: "A release",
      url: "https://example.com/release",
      sourceName: "Official blog",
      format: "video",
      publishedAt: daysAgo(1),
      collectedAt: expect.any(Date),
      axes: ["components"],
      kept: false,
    });
    expect(JSON.stringify(result)).not.toContain("PRIVATE-EXCERPT");
  });

  it("filters by axis and by format, and counts before the page", async () => {
    const video = await add({ axes: ["components"], format: "video", publishedAt: daysAgo(1) });
    await add({ axes: ["components"], format: "article", publishedAt: daysAgo(2) });
    await add({ axes: [], format: "video", publishedAt: daysAgo(3) });

    expect((await listShowcase(db, { packId: PACK, page: 1, axis: "components" })).total).toBe(2);
    expect((await listShowcase(db, { packId: PACK, page: 1, format: "video" })).total).toBe(2);
    expect(ids(await listShowcase(db, { packId: PACK, page: 1, axis: "components", format: "video" }))).toEqual([video]);
  });

  it("takes a shorter page, and counts nothing when told not to", async () => {
    const added = [];
    for (let index = 0; index < 5; index += 1) {
      added.push(await add({ publishedAt: daysAgo(index) }));
    }

    const short = await listShowcase(db, { packId: PACK, page: 1, limit: 2 });
    expect(ids(short)).toEqual(added.slice(0, 2));
    expect(short.total).toBe(5);
    expect(ids(await listShowcase(db, { packId: PACK, page: 2, limit: 2 }))).toEqual(added.slice(2, 4));

    const uncounted = await listShowcase(db, { packId: PACK, page: 1, limit: 2, withTotal: false });
    expect(ids(uncounted)).toEqual(added.slice(0, 2));
    expect(uncounted).not.toHaveProperty("total");
  });

  it("pages by 20, and a page below 1 is page 1", async () => {
    for (let index = 0; index < SHOWCASE_PAGE_SIZE + 3; index += 1) {
      await add({ publishedAt: daysAgo(index) });
    }

    expect(SHOWCASE_PAGE_SIZE).toBe(20);
    const first = await listShowcase(db, { packId: PACK, page: 1 });
    expect(first.items).toHaveLength(20);
    expect(first.total).toBe(23);
    expect((await listShowcase(db, { packId: PACK, page: 2 })).items).toHaveLength(3);
    expect(ids(await listShowcase(db, { packId: PACK, page: 0 }))).toEqual(ids(first));
  });
});
