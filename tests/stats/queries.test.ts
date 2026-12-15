import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { collectRuns, packs, sources } from "@/db/schema";
import { RISING_MIN_DAYS } from "@/stats/rising";
import { getPackStats, getSiteTotals, MIN_DAYS_OF_DATA } from "@/stats/queries";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack } from "../helpers/inbox";

const PACK = "salesforce";
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
// Tuesday 15 December 2026, 12:00 UTC (13:00 in Paris).
const NOW = new Date(Date.UTC(2026, 11, 15, 12, 0, 0));
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY);

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  await addPack(db, PACK, [
    { key: "en-feed", lang: "en" },
    { key: "fr-feed", lang: "fr" },
  ]);
  await addPack(db, "other");
});

afterEach(async () => {
  await closeTestDb(db);
});

function add(overrides: Parameters<typeof addItem>[2] = {}, pack = PACK) {
  return addItem(db, pack, { sourceKey: pack === PACK ? "en-feed" : "feed", collectedAt: daysAgo(1), ...overrides });
}

describe("getPackStats", () => {
  it("needs 7 days of data for a chart", () => {
    expect(MIN_DAYS_OF_DATA).toBe(7);
  });

  it("gives zeros for a pack without items", async () => {
    const stats = await getPackStats(db, PACK, NOW, 7);

    expect(stats.daily).toHaveLength(7);
    expect(stats.daily.every((day) => day.count === 0)).toBe(true);
    expect(stats.byAxis).toEqual([{ axis: "components", count: 0 }]);
    expect(stats.funnel).toEqual({ collected: 0, passed: 0, sorted: 0, kept: 0 });
    expect(stats.langs).toEqual({ collected: { fr: 0, en: 0 }, kept: { fr: 0, en: 0 } });
    expect(stats.daysOfData).toBe(0);
    expect(stats.rising).toEqual([]);
    expect(stats.risingReady).toBe(false);
  });

  it("counts the items past the filter per day in Paris, the empty days included", async () => {
    await add({ collectedAt: daysAgo(0) });
    await add({ collectedAt: daysAgo(0) });
    // 23:30 UTC on the 14th is 00:30 on the 15th in Paris.
    await add({ collectedAt: new Date(Date.UTC(2026, 11, 14, 23, 30)) });
    await add({ collectedAt: daysAgo(2) });
    await add({ collectedAt: daysAgo(0), state: "filtered" });
    await add({ collectedAt: daysAgo(8) });
    await add({ collectedAt: daysAgo(0) }, "other");

    const { daily } = await getPackStats(db, PACK, NOW, 7);

    expect(daily.map((day) => day.day)).toEqual([
      "2026-12-09",
      "2026-12-10",
      "2026-12-11",
      "2026-12-12",
      "2026-12-13",
      "2026-12-14",
      "2026-12-15",
    ]);
    expect(daily.map((day) => day.count)).toEqual([0, 0, 0, 0, 1, 0, 3]);
  });

  it("counts the items of each axis, in the pack's order, past the filter and within the window", async () => {
    await add({ axes: ["components"] });
    await add({ axes: ["components"] });
    await add({ axes: [] });
    await add({ axes: ["components"], state: "filtered" });
    await add({ axes: ["components"], collectedAt: daysAgo(40) });

    expect((await getPackStats(db, PACK, NOW, 30)).byAxis).toEqual([{ axis: "components", count: 2 }]);
  });

  it("follows the items from the collection to the selection, within the window", async () => {
    await add({ state: "filtered" });
    await add({ state: "filtered" });
    await add({ state: "new" });
    await add({ state: "discarded", decidedAt: daysAgo(0) });
    await add({ state: "retained", decidedAt: daysAgo(0) });
    await add({ state: "retained", collectedAt: daysAgo(31) });

    expect((await getPackStats(db, PACK, NOW, 30)).funnel).toEqual({ collected: 5, passed: 3, sorted: 2, kept: 1 });
    expect((await getPackStats(db, PACK, NOW, 90)).funnel).toEqual({ collected: 6, passed: 4, sorted: 3, kept: 2 });
  });

  it("splits the collected and the kept items by the language of their source", async () => {
    await add({ sourceKey: "fr-feed" });
    await add({ sourceKey: "fr-feed", state: "retained" });
    await add({ sourceKey: "en-feed" });
    await add({ sourceKey: "en-feed", state: "filtered" });

    expect((await getPackStats(db, PACK, NOW, 30)).langs).toEqual({ collected: { fr: 2, en: 2 }, kept: { fr: 1, en: 0 } });
  });

  it("counts the days since the first item, up to the window", async () => {
    await add({ collectedAt: daysAgo(3) });
    expect((await getPackStats(db, PACK, NOW, 7)).daysOfData).toBe(4);

    await add({ collectedAt: daysAgo(50) });
    expect((await getPackStats(db, PACK, NOW, 7)).daysOfData).toBe(7);
    expect((await getPackStats(db, PACK, NOW, 30)).daysOfData).toBe(30);
  });

  it("finds what is rising among the pack's words, in the titles past the filter", async () => {
    // Two weeks of data: the week before can be compared.
    await add({ title: "An old post", collectedAt: daysAgo(20) });
    for (let index = 0; index < 3; index += 1) {
      await add({ title: "A new LWC component", collectedAt: daysAgo(1) });
      await add({ title: "LWC component again", collectedAt: daysAgo(1), state: "filtered" });
    }

    const { rising } = await getPackStats(db, PACK, NOW, 7);

    // Same rise and count: by name.
    expect(rising.map((entry) => entry.term)).toEqual(["component", "lwc"]);
    expect(rising[1]).toEqual({ term: "lwc", current: 3, previous: 0 });
  });
});

describe("rising terms left out", () => {
  it("are not computed when the caller does not show them", async () => {
    await add({ title: "An old post", collectedAt: daysAgo(20) });
    for (let index = 0; index < 3; index += 1) {
      await add({ title: "A new LWC component", collectedAt: daysAgo(1) });
    }

    const stats = await getPackStats(db, PACK, NOW, 30, { rising: false });

    expect(stats.rising).toEqual([]);
    expect(stats.funnel.collected).toBe(4);
  });
});

describe("rising terms on a young pack", () => {
  it("waits for two weeks of data, since an empty week before would make every word rise", async () => {
    expect(RISING_MIN_DAYS).toBe(14);
    for (let index = 0; index < 3; index += 1) {
      await add({ title: "A new LWC component", collectedAt: daysAgo(1) });
    }
    await add({ title: "First post", collectedAt: daysAgo(12) });

    const young = await getPackStats(db, PACK, NOW, 7);
    expect(young.risingReady).toBe(false);
    expect(young.rising).toEqual([]);

    await add({ title: "Older post", collectedAt: daysAgo(13) });
    const ready = await getPackStats(db, PACK, NOW, 7);
    expect(ready.risingReady).toBe(true);
    expect(ready.rising.map((entry) => entry.term)).toEqual(["component", "lwc"]);
  });
});

describe("getSiteTotals", () => {
  it("adds up the packs still followed and gives the last collection", async () => {
    await add({ state: "filtered" });
    await add({ state: "new" });
    await add({ state: "retained" });
    await add({ state: "new" }, "other");
    await addPack(db, "gone");
    await add({ state: "retained" }, "gone");
    await db.update(packs).set({ archivedAt: daysAgo(1) }).where(eq(packs.id, "gone"));
    await db.insert(collectRuns).values({
      startedAt: daysAgo(1),
      finishedAt: new Date(daysAgo(1).getTime() + HOUR),
      itemsNew: 2,
      itemsFiltered: 2,
    });

    expect(await getSiteTotals(db)).toEqual({
      collected: 4,
      passed: 3,
      kept: 1,
      lastCollectionAt: new Date(daysAgo(1).getTime() + HOUR),
    });
  });

  it("counts every item the collection brought in, even once the filtered ones are purged, and those added by hand", async () => {
    // Two runs brought 3 new items and 5 filtered ones; the filtered ones are gone from the table since.
    await db.insert(collectRuns).values([
      { startedAt: daysAgo(100), finishedAt: daysAgo(100), itemsNew: 2, itemsFiltered: 4 },
      { startedAt: daysAgo(1), finishedAt: daysAgo(1), itemsNew: 1, itemsFiltered: 1 },
    ]);
    await add({ state: "new" });
    await add({ state: "new" });
    await add({ state: "new" });
    await add({ state: "filtered" });
    // An item a member added by hand, through the pack's manual source: no run counts it.
    await db.insert(sources).values({
      id: `${PACK}/manual`,
      key: "manual",
      packId: PACK,
      name: "Added by hand",
      url: "",
      type: "manual",
      lang: "en",
      category: "search",
      method: "pull",
      owner: "",
      filter: "all",
    });
    await add({ sourceKey: "manual", state: "retained" });

    expect((await getSiteTotals(db)).collected).toBe(9);
  });

  it("gives zeros and no collection on an empty site", async () => {
    expect(await getSiteTotals(db)).toEqual({ collected: 0, passed: 0, kept: 0, lastCollectionAt: null });
  });
});
