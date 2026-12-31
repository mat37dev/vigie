import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { items, type ItemState } from "@/db/schema";
import { countDecisionsBySource, retentionRate } from "@/sources/decisions";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack } from "../helpers/inbox";

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  await addPack(db, "salesforce", [{ key: "blog" }, { key: "forum" }, { key: "quiet" }]);
  await addPack(db, "other", [{ key: "blog" }]);
});

afterEach(async () => {
  await closeTestDb(db);
});

async function addItems(packId: string, sourceKey: string, state: ItemState, count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await addItem(db, packId, { sourceKey, state });
  }
}

describe("countDecisionsBySource", () => {
  it("counts the items of each source of the pack by state, all time", async () => {
    await addItems("salesforce", "blog", "retained", 3);
    await addItems("salesforce", "blog", "discarded", 9);
    await addItems("salesforce", "blog", "new", 4);
    await addItems("salesforce", "blog", "filtered", 7);
    await addItems("salesforce", "blog", "expired", 5);
    await addItems("salesforce", "forum", "discarded", 2);
    // Another pack's items never count, even for a source with the same key.
    await addItems("other", "blog", "retained", 5);

    const counts = await countDecisionsBySource(db, "salesforce");

    expect(counts.get("salesforce/blog")).toEqual({ sourceId: "salesforce/blog", retained: 3, discarded: 9, new: 4, filtered: 7, expired: 5 });
    expect(counts.get("salesforce/forum")).toEqual({ sourceId: "salesforce/forum", retained: 0, discarded: 2, new: 0, filtered: 0, expired: 0 });
    // A source without items is absent.
    expect(counts.has("salesforce/quiet")).toBe(false);
    expect(counts.has("other/blog")).toBe(false);
  });

  it("follows a decision made again: an item returned to the inbox no longer counts as kept", async () => {
    const id = await addItem(db, "salesforce", { sourceKey: "blog", state: "retained" });
    expect((await countDecisionsBySource(db, "salesforce")).get("salesforce/blog")?.retained).toBe(1);

    await db.update(items).set({ state: "new" }).where(eq(items.id, id));

    expect((await countDecisionsBySource(db, "salesforce")).get("salesforce/blog")).toMatchObject({ retained: 0, new: 1 });
  });

  it("with a start, only counts the decisions made since then; the other states stay the current ones", async () => {
    const since = new Date("2026-11-10T00:00:00Z");
    await addItem(db, "salesforce", { sourceKey: "blog", state: "retained", decidedAt: since });
    await addItem(db, "salesforce", { sourceKey: "blog", state: "retained", decidedAt: new Date("2026-11-09T23:59:59Z") });
    await addItem(db, "salesforce", { sourceKey: "blog", state: "discarded", decidedAt: new Date("2026-12-01T00:00:00Z") });
    await addItem(db, "salesforce", { sourceKey: "blog", state: "discarded" });
    await addItems("salesforce", "blog", "new", 2);
    await addItems("salesforce", "blog", "filtered", 1);
    await addItem(db, "salesforce", { sourceKey: "blog", state: "expired", decidedAt: since });
    await addItem(db, "salesforce", { sourceKey: "blog", state: "expired", decidedAt: new Date("2026-11-09T23:59:59Z") });

    expect((await countDecisionsBySource(db, "salesforce", { since })).get("salesforce/blog")).toEqual({
      sourceId: "salesforce/blog",
      retained: 1,
      discarded: 1,
      new: 2,
      filtered: 1,
      expired: 1,
    });
    // Without a start every decision counts, as on the public method page.
    expect((await countDecisionsBySource(db, "salesforce")).get("salesforce/blog")).toMatchObject({ retained: 2, discarded: 2 });
  });

  it("is empty for a pack without items or an unknown pack", async () => {
    expect((await countDecisionsBySource(db, "salesforce")).size).toBe(0);
    expect((await countDecisionsBySource(db, "unknown")).size).toBe(0);
  });
});

describe("retentionRate", () => {
  it("divides the kept items by the kept and discarded ones", () => {
    expect(retentionRate({ retained: 3, discarded: 9 })).toBe(0.25);
    expect(retentionRate({ retained: 2, discarded: 0 })).toBe(1);
    expect(retentionRate({ retained: 0, discarded: 4 })).toBe(0);
  });

  it("is null when nothing has been sorted", () => {
    expect(retentionRate({ retained: 0, discarded: 0 })).toBeNull();
  });
});
