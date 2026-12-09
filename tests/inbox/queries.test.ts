import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { items } from "@/db/schema";
import {
  discardItem,
  lastDiscard,
  listInbox,
  listOwnedPackIds,
  listSourceHealth,
  restoreItem,
} from "@/inbox/queries";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack } from "../helpers/inbox";

const PACK = "salesforce";
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 8, 12, 0, 0);
const daysAgo = (days: number) => new Date(NOW - days * DAY);

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  await addPack(db, PACK, [{ key: "feed" }]);
});

afterEach(async () => {
  await closeTestDb(db);
});

async function stateOf(id: number) {
  const [row] = await db.select().from(items).where(eq(items.id, id));
  return row;
}

describe("listInbox", () => {
  it("lists only new items of the pack, newest first", async () => {
    await addPack(db, "other");
    const old = await addItem(db, PACK, { publishedAt: daysAgo(3) });
    const recent = await addItem(db, PACK, { publishedAt: daysAgo(1) });
    await addItem(db, PACK, { publishedAt: daysAgo(0), state: "discarded" });
    await addItem(db, PACK, { publishedAt: daysAgo(0), state: "filtered" });
    await addItem(db, PACK, { publishedAt: daysAgo(0), state: "retained" });
    await addItem(db, "other", { publishedAt: daysAgo(0) });

    const { items: listed, total } = await listInbox(db, { packId: PACK, page: 1 });

    expect(listed.map((entry) => entry.id)).toEqual([recent, old]);
    expect(total).toBe(2);
    expect(listed[0]).toMatchObject({
      title: expect.any(String),
      url: expect.any(String),
      excerpt: "An excerpt",
      lang: "en",
      sourceName: "Source feed",
      axes: [],
    });
  });

  it("an item without a date is ordered by its collection date", async () => {
    const dated = await addItem(db, PACK, { publishedAt: daysAgo(5), collectedAt: daysAgo(0) });
    const undatedRecent = await addItem(db, PACK, { publishedAt: null, collectedAt: daysAgo(2) });
    const undatedOld = await addItem(db, PACK, { publishedAt: null, collectedAt: daysAgo(9) });

    const { items: listed } = await listInbox(db, { packId: PACK, page: 1 });

    expect(listed.map((entry) => entry.id)).toEqual([undatedRecent, dated, undatedOld]);
    expect(listed[0].publishedAt).toBeNull();
  });

  it("orders items with the same date by id, newest id first", async () => {
    const date = daysAgo(1);
    const first = await addItem(db, PACK, { publishedAt: date });
    const second = await addItem(db, PACK, { publishedAt: date });

    const { items: listed } = await listInbox(db, { packId: PACK, page: 1 });

    expect(listed.map((entry) => entry.id)).toEqual([second, first]);
  });

  it("ownerHandle restricts to that member's sources", async () => {
    await addPack(db, "shared", [
      { key: "mine", owner: "mat37dev" },
      { key: "theirs", owner: "octocat" },
    ]);
    const mine = await addItem(db, "shared", { sourceKey: "mine" });
    await addItem(db, "shared", { sourceKey: "theirs" });

    const restricted = await listInbox(db, { packId: "shared", ownerHandle: "mat37dev", page: 1 });
    const everything = await listInbox(db, { packId: "shared", page: 1 });

    expect(restricted.items.map((entry) => entry.id)).toEqual([mine]);
    expect(restricted.total).toBe(1);
    expect(everything.total).toBe(2);
  });

  it("ownerHandle matches an owner written in another case", async () => {
    await addPack(db, "shared", [
      { key: "mixed", owner: "D-Seonay" },
      { key: "other", owner: "octocat" },
    ]);
    const mixed = await addItem(db, "shared", { sourceKey: "mixed" });
    await addItem(db, "shared", { sourceKey: "other" });

    const lower = await listInbox(db, { packId: "shared", ownerHandle: "d-seonay", page: 1 });
    const upper = await listInbox(db, { packId: "shared", ownerHandle: "D-SEONAY", page: 1 });

    expect(lower.items.map((entry) => entry.id)).toEqual([mixed]);
    expect(upper.items.map((entry) => entry.id)).toEqual([mixed]);
    expect(lower.total).toBe(1);
  });

  describe("pagination", () => {
    let ids: number[];

    beforeEach(async () => {
      ids = [];
      for (let index = 0; index < 120; index++) {
        // Item 0 is the newest.
        ids.push(await addItem(db, PACK, { publishedAt: new Date(NOW - index * 60_000) }));
      }
    });

    it("page 2 returns items 51 to 100 and total stays the full count", async () => {
      const first = await listInbox(db, { packId: PACK, page: 1 });
      const second = await listInbox(db, { packId: PACK, page: 2 });

      expect(first.items).toHaveLength(50);
      expect(second.items.map((entry) => entry.id)).toEqual(ids.slice(50, 100));
      expect(second.total).toBe(120);
      expect(first.total).toBe(120);
    });

    it("the last page holds the remainder", async () => {
      const third = await listInbox(db, { packId: PACK, page: 3 });

      expect(third.items.map((entry) => entry.id)).toEqual(ids.slice(100));
    });

    it("a page beyond the end is empty and keeps the total", async () => {
      const beyond = await listInbox(db, { packId: PACK, page: 4 });

      expect(beyond.items).toEqual([]);
      expect(beyond.total).toBe(120);
    });

    it("a page below 1 or not an integer is treated as page 1", async () => {
      const first = await listInbox(db, { packId: PACK, page: 1 });

      for (const page of [0, -3, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
        const result = await listInbox(db, { packId: PACK, page });
        expect(result.items.map((entry) => entry.id)).toEqual(first.items.map((entry) => entry.id));
        expect(result.total).toBe(120);
      }
    });
  });
});

describe("discardItem and restoreItem", () => {
  it("discard records who and when, and removes the item from the inbox", async () => {
    const id = await addItem(db, PACK);
    const before = Date.now();

    expect(await discardItem(db, id, "user-1")).toBe(true);

    const row = await stateOf(id);
    expect(row.state).toBe("discarded");
    expect(row.decidedBy).toBe("user-1");
    expect(row.decidedAt).toBeInstanceOf(Date);
    expect(row.decidedAt!.getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect((await listInbox(db, { packId: PACK, page: 1 })).total).toBe(0);
  });

  it("discarding a retained item returns false and changes nothing", async () => {
    const id = await addItem(db, PACK, { state: "retained", decidedBy: "user-9", decidedAt: daysAgo(2) });
    const before = await stateOf(id);

    expect(await discardItem(db, id, "user-1")).toBe(false);

    expect(await stateOf(id)).toEqual(before);
  });

  it("discarding an item that does not exist returns false", async () => {
    expect(await discardItem(db, 999, "user-1")).toBe(false);
  });

  it("discarding twice only succeeds once", async () => {
    const id = await addItem(db, PACK);

    expect(await discardItem(db, id, "user-1")).toBe(true);
    expect(await discardItem(db, id, "user-2")).toBe(false);
    expect((await stateOf(id)).decidedBy).toBe("user-1");
  });

  it("restore brings a discarded item back", async () => {
    const id = await addItem(db, PACK);
    await discardItem(db, id, "user-1");

    expect(await restoreItem(db, id)).toBe(true);

    const row = await stateOf(id);
    expect(row.state).toBe("new");
    expect(row.decidedBy).toBeNull();
    expect(row.decidedAt).toBeNull();
    expect((await listInbox(db, { packId: PACK, page: 1 })).total).toBe(1);
  });

  it("restoring an item that is not discarded returns false and changes nothing", async () => {
    const fresh = await addItem(db, PACK);
    const retained = await addItem(db, PACK, { state: "retained", decidedBy: "user-9", decidedAt: daysAgo(2) });
    const before = await stateOf(retained);

    expect(await restoreItem(db, fresh)).toBe(false);
    expect(await restoreItem(db, retained)).toBe(false);

    expect(await stateOf(retained)).toEqual(before);
  });
});

describe("listSourceHealth", () => {
  it("source health reports the last error and the count of new items", async () => {
    await addPack(db, "health", [
      {
        key: "broken",
        name: "Broken feed",
        owner: "mat37dev",
        lastRunAt: daysAgo(1),
        lastStatus: "error",
        lastError: "HTTP 503",
      },
      { key: "healthy", name: "Healthy feed", lastRunAt: daysAgo(0), lastStatus: "ok" },
      { key: "never", name: "Never run" },
      { key: "gone", name: "Gone feed", removedAt: daysAgo(4), lastRunAt: daysAgo(6), lastStatus: "ok" },
    ]);
    await addItem(db, "health", { sourceKey: "broken" });
    await addItem(db, "health", { sourceKey: "healthy" });
    await addItem(db, "health", { sourceKey: "healthy" });
    await addItem(db, "health", { sourceKey: "healthy", state: "discarded" });
    await addItem(db, "health", { sourceKey: "gone" });
    await addItem(db, PACK, { sourceKey: "feed" });

    const health = await listSourceHealth(db, "health");

    expect(health).toEqual([
      {
        id: "health/broken",
        name: "Broken feed",
        owner: "mat37dev",
        lastRunAt: daysAgo(1),
        lastStatus: "error",
        lastError: "HTTP 503",
        newCount: 1,
        removed: false,
      },
      {
        id: "health/healthy",
        name: "Healthy feed",
        owner: "octocat",
        lastRunAt: daysAgo(0),
        lastStatus: "ok",
        lastError: null,
        newCount: 2,
        removed: false,
      },
      {
        id: "health/never",
        name: "Never run",
        owner: "octocat",
        lastRunAt: null,
        lastStatus: null,
        lastError: null,
        newCount: 0,
        removed: false,
      },
      {
        id: "health/gone",
        name: "Gone feed",
        owner: "octocat",
        lastRunAt: daysAgo(6),
        lastStatus: "ok",
        lastError: null,
        newCount: 1,
        removed: true,
      },
    ]);
  });
});

describe("listOwnedPackIds", () => {
  it("lists the packs where the member owns a source that is not removed, ignoring case", async () => {
    await addPack(db, "mine-upper", [{ key: "feed", owner: "Mat37Dev" }]);
    await addPack(db, "mine-lower", [{ key: "a", owner: "someone" }, { key: "b", owner: "mat37dev" }]);
    await addPack(db, "removed-only", [{ key: "feed", owner: "mat37dev", removedAt: daysAgo(2) }]);
    await addPack(db, "theirs", [{ key: "feed", owner: "someone" }]);

    const owned = await listOwnedPackIds(db, "mat37dev");

    expect([...owned].sort()).toEqual(["mine-lower", "mine-upper"]);
  });

  it("is empty for a member who owns nothing", async () => {
    expect((await listOwnedPackIds(db, "nobody")).size).toBe(0);
  });
});

describe("lastDiscard", () => {
  it("returns the most recent discard of that user in that pack", async () => {
    const earlier = await addItem(db, PACK, { title: "Earlier" });
    const later = await addItem(db, PACK, { title: "Later" });
    await discardItem(db, earlier, "user-1");
    await new Promise((resolve) => setTimeout(resolve, 20));
    await discardItem(db, later, "user-1");

    expect(await lastDiscard(db, { packId: PACK, userId: "user-1", since: daysAgo(1) })).toEqual({
      id: later,
      title: "Later",
    });
  });

  it("ignores an item that carries a decision but is no longer discarded", async () => {
    await addItem(db, PACK, { state: "retained", decidedBy: "user-1", decidedAt: new Date() });

    expect(await lastDiscard(db, { packId: PACK, userId: "user-1", since: daysAgo(1) })).toBeNull();
  });

  it("ignores another user's discard, another pack, a restored item and one older than the window", async () => {
    await addPack(db, "other");
    const theirs = await addItem(db, PACK);
    const elsewhere = await addItem(db, "other");
    const restored = await addItem(db, PACK);
    const stale = await addItem(db, PACK);
    await discardItem(db, theirs, "user-2");
    await discardItem(db, elsewhere, "user-1");
    await discardItem(db, restored, "user-1");
    await restoreItem(db, restored);
    await discardItem(db, stale, "user-1");
    await db.update(items).set({ decidedAt: new Date(Date.now() - 11 * 60 * 1000) }).where(eq(items.id, stale));

    const since = new Date(Date.now() - 10 * 60 * 1000);

    expect(await lastDiscard(db, { packId: PACK, userId: "user-1", since })).toBeNull();
  });
});
