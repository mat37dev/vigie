import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { itemReads, items, packs, sourceStats } from "@/db/schema";
import {
  discardItem,
  lastDiscard,
  listInbox,
  listOwnedPackIds,
  listSourceHealth,
  markRead,
  markUnread,
  listPacks,
  undoDiscard,
} from "@/inbox/queries";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack, addUser } from "../helpers/inbox";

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

/** Undoes the member's last discard in the pack. */
async function undoLast(userId: string): Promise<number> {
  const last = await lastDiscard(db, { packId: PACK, userId, since: new Date(Date.now() - 60_000) });
  return undoDiscard(db, last?.id ?? 0, userId);
}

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

describe("discardItem and undoDiscard", () => {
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

    expect(await undoLast("user-1")).toBe(1);

    const row = await stateOf(id);
    expect(row.state).toBe("new");
    expect(row.decidedBy).toBeNull();
    expect(row.decidedAt).toBeNull();
    expect((await listInbox(db, { packId: PACK, page: 1 })).total).toBe(1);
  });

  it("an undo does not touch an item that is not discarded", async () => {
    const retained = await addItem(db, PACK, { state: "retained", decidedBy: "user-1", decidedAt: daysAgo(2) });
    const before = await stateOf(retained);

    expect(await undoDiscard(db, daysAgo(2).getTime() * 1000, "user-1")).toBe(0);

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
        lastSuccessAt: daysAgo(3),
        consecutiveFailures: 5,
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

    const health = await listSourceHealth(db, "health", daysAgo(0));

    expect(health).toEqual([
      {
        id: "health/broken",
        name: "Broken feed",
        owner: "mat37dev",
        lastRunAt: daysAgo(1),
        lastStatus: "error",
        lastError: "HTTP 503",
        retryAt: null,
        state: { kind: "down", days: 3, never: false },
        failures: 5,
        lastNewDay: null,
        lastGivenDay: null,
        newCount: 1,
        removed: false,
        manual: false,
      },
      {
        id: "health/healthy",
        name: "Healthy feed",
        owner: "octocat",
        lastRunAt: daysAgo(0),
        lastStatus: "ok",
        lastError: null,
        retryAt: null,
        state: { kind: "ok" },
        failures: 0,
        lastNewDay: null,
        lastGivenDay: null,
        newCount: 2,
        removed: false,
        manual: false,
      },
      {
        id: "health/never",
        name: "Never run",
        owner: "octocat",
        lastRunAt: null,
        lastStatus: null,
        lastError: null,
        retryAt: null,
        state: { kind: "unread" },
        failures: 0,
        lastNewDay: null,
        lastGivenDay: null,
        newCount: 0,
        removed: false,
        manual: false,
      },
      {
        id: "health/gone",
        name: "Gone feed",
        owner: "octocat",
        lastRunAt: daysAgo(6),
        lastStatus: "ok",
        lastError: null,
        retryAt: null,
        state: { kind: "ok" },
        failures: 0,
        lastNewDay: null,
        lastGivenDay: null,
        newCount: 1,
        removed: true,
        manual: false,
      },
    ]);
  });

  it("puts the sources to look at first: down, silent, then those whose last attempt failed, then those asked to wait", async () => {
    const now = daysAgo(0);
    const read = { firstSeenAt: daysAgo(90), lastRunAt: now, lastSuccessAt: now, lastStatus: "ok" } as const;
    await addPack(db, "order", [
      { key: "a-ok", ...read },
      { key: "g-postponed", ...read, lastSuccessAt: daysAgo(1), lastStatus: "postponed", consecutiveFailures: 1, retryAt: daysAgo(-0.05) },
      { key: "b-failing", ...read, lastSuccessAt: daysAgo(1), lastStatus: "error", consecutiveFailures: 2 },
      { key: "c-silent", ...read },
      { key: "d-down", ...read, lastSuccessAt: daysAgo(4), lastStatus: "error", consecutiveFailures: 8 },
      { key: "e-gone", ...read, lastSuccessAt: daysAgo(9), lastStatus: "error", consecutiveFailures: 8, removedAt: daysAgo(5) },
      { key: "f-ok", ...read },
    ]);
    const today = now.toISOString().slice(0, 10);
    await db
      .insert(sourceStats)
      .values(["a-ok", "b-failing", "d-down", "f-ok", "g-postponed"].map((key) => ({ sourceId: `order/${key}`, day: today, newCount: 1 })));

    const health = await listSourceHealth(db, "order", now);

    expect(health.map((source) => [source.id, source.state.kind])).toEqual([
      ["order/d-down", "down"],
      ["order/c-silent", "silent"],
      ["order/b-failing", "failing"],
      ["order/g-postponed", "postponed"],
      ["order/a-ok", "ok"],
      ["order/f-ok", "ok"],
      ["order/e-gone", "failing"],
    ]);
    expect(health[3].retryAt).toEqual(daysAgo(-0.05));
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
      id: expect.any(Number),
      reason: null,
      itemId: later,
      title: "Later",
      count: 1,
      at: (await stateOf(later)).decidedAt,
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
    await undoLast("user-1");
    await discardItem(db, stale, "user-1");
    await db.update(items).set({ decidedAt: new Date(Date.now() - 11 * 60 * 1000) }).where(eq(items.id, stale));

    const since = new Date(Date.now() - 10 * 60 * 1000);

    expect(await lastDiscard(db, { packId: PACK, userId: "user-1", since })).toBeNull();
  });
});

describe("read status", () => {
  it("is per member: an item one member read stays unread for the other", async () => {
    const alice = await addUser(db, "alice");
    const bob = await addUser(db, "bob");
    const read = await addItem(db, PACK, { publishedAt: daysAgo(1) });
    const unread = await addItem(db, PACK, { publishedAt: daysAgo(2) });

    expect(await markRead(db, read, alice)).toBe(true);

    const forAlice = await listInbox(db, { packId: PACK, page: 1, readerId: alice });
    expect(forAlice.items.map((item) => [item.id, item.read])).toEqual([
      [read, true],
      [unread, false],
    ]);
    expect(forAlice.unread).toBe(1);

    const forBob = await listInbox(db, { packId: PACK, page: 1, readerId: bob });
    expect(forBob.items.map((item) => item.read)).toEqual([false, false]);
    expect(forBob.unread).toBe(2);
  });

  it("without a reader every item is unread", async () => {
    await addItem(db, PACK);

    const { items: rows, total, unread } = await listInbox(db, { packId: PACK, page: 1 });

    expect(rows.map((item) => item.read)).toEqual([false]);
    expect([total, unread]).toEqual([1, 1]);
  });

  it("unreadOnly lists only the reader's unread items and keeps both counts", async () => {
    const alice = await addUser(db, "alice");
    const read = await addItem(db, PACK);
    const unread = await addItem(db, PACK);
    await markRead(db, read, alice);

    const view = await listInbox(db, { packId: PACK, page: 1, readerId: alice, unreadOnly: true });

    expect(view.items.map((item) => item.id)).toEqual([unread]);
    expect(view.total).toBe(2);
    expect(view.unread).toBe(1);
  });

  it("marking read twice succeeds once and keeps the first date", async () => {
    const alice = await addUser(db, "alice");
    const itemId = await addItem(db, PACK);

    expect(await markRead(db, itemId, alice)).toBe(true);
    const [first] = await db.select().from(itemReads);
    expect(await markRead(db, itemId, alice)).toBe(false);
    const rows = await db.select().from(itemReads);

    expect(rows).toEqual([first]);
  });

  it("marking an item that does not exist returns false and stores nothing", async () => {
    const alice = await addUser(db, "alice");

    expect(await markRead(db, 999_999, alice)).toBe(false);
    expect(await db.select().from(itemReads)).toEqual([]);
  });

  it("marking unread removes only that member's status", async () => {
    const alice = await addUser(db, "alice");
    const bob = await addUser(db, "bob");
    const itemId = await addItem(db, PACK);
    await markRead(db, itemId, alice);
    await markRead(db, itemId, bob);

    expect(await markUnread(db, itemId, alice)).toBe(true);
    expect(await markUnread(db, itemId, alice)).toBe(false);

    const rows = await db.select().from(itemReads);
    expect(rows.map((row) => row.userId)).toEqual([bob]);
  });

  it("the status goes away with the item", async () => {
    const alice = await addUser(db, "alice");
    const itemId = await addItem(db, PACK);
    await markRead(db, itemId, alice);

    await db.delete(items).where(eq(items.id, itemId));

    expect(await db.select().from(itemReads)).toEqual([]);
  });

  it("a discarded item keeps its status and shows it again once restored", async () => {
    const alice = await addUser(db, "alice");
    const itemId = await addItem(db, PACK);
    await markRead(db, itemId, alice);

    await discardItem(db, itemId, alice);
    expect((await listInbox(db, { packId: PACK, page: 1, readerId: alice })).items).toEqual([]);
    await undoLast(alice);

    const { items: rows } = await listInbox(db, { packId: PACK, page: 1, readerId: alice });
    expect(rows.map((item) => item.read)).toEqual([true]);
  });
});

describe("listPacks", () => {
  it("lists the packs in the files, not the archived ones", async () => {
    await addPack(db, "active");
    await addPack(db, "gone");
    await db.update(packs).set({ archivedAt: new Date("2026-12-10T08:00:00Z") }).where(eq(packs.id, "gone"));

    expect((await listPacks(db)).map((pack) => pack.id)).toContain("active");
    expect((await listPacks(db)).map((pack) => pack.id)).not.toContain("gone");
  });
});
