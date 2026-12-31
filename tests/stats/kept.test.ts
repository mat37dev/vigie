import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { items, itemSheets, packs, type Impact } from "@/db/schema";
import { startOfDay } from "@/digests/week";
import { listPublicItems } from "@/public/queries";
import { firstDayOf, getPackStats, type StatsWindow, TOP_TAGS } from "@/stats/queries";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack } from "../helpers/inbox";
import { makePack } from "../helpers/packs";

/*
 * The impact and the tags of the kept items are counted as the selection filters them: a bar says how many items its
 * link opens. So these tests compare the two rather than trust either.
 */

const PACK = "salesforce";
const DAY = 24 * 60 * 60 * 1000;
// Tuesday 15 December 2026, 12:00 UTC (13:00 in Paris).
const NOW = new Date(Date.UTC(2026, 11, 15, 12, 0, 0));
const TODAY = "2026-12-15";
const WINDOWS: StatsWindow[] = [7, 30, 90];
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY);

const base = makePack(PACK, []).config;
const axis = (id: string) => ({ ...base.axes[0], id });
const config = { ...base, axes: [axis("components"), axis("security"), axis("market")] };

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  await addPack(db, PACK);
  await addPack(db, "other");
  await db.update(packs).set({ config }).where(eq(packs.id, PACK));
});

afterEach(async () => {
  await closeTestDb(db);
});

type Sheet = { impact?: Impact; axis?: string; tags?: string[] };

/** A kept item with its sheet, kept yesterday unless said otherwise. */
async function keep(sheet: Sheet = {}, overrides: Parameters<typeof addItem>[2] = {}, pack = PACK): Promise<number> {
  const itemId = await addItem(db, pack, { state: "retained", collectedAt: daysAgo(1), decidedAt: daysAgo(1), ...overrides });
  await db.insert(itemSheets).values({
    itemId,
    summary: "What changed.",
    summaryLang: "en",
    authorIdentity: true,
    intention: true,
    freshness: true,
    evidence: true,
    crossChecked: false,
    relevance: true,
    impact: "low",
    impactNote: "Why.",
    axis: "components",
    ...sheet,
  });
  return itemId;
}

const statsOver = (days: StatsWindow) =>
  getPackStats(db, { pack: { id: PACK, config }, firstCollectedAt: daysAgo(100), today: TODAY, days, parts: ["impact", "tags"] });

/** How many items the selection shows under a filter, over the same period. */
const inSelection = async (days: StatsWindow, filter: { axis?: string; tag?: string } = {}) =>
  (await listPublicItems(db, { packId: PACK, page: 1, since: startOfDay(firstDayOf(days, TODAY)), ...filter })).total;

describe("the impact of the kept items", () => {
  it("is split per axis of the sheet, in the pack's order, the axes without any included", async () => {
    // The axes the filter gave the item do not count: the member chose the one of the sheet.
    await keep({ axis: "security", impact: "high" }, { axes: ["components", "market"] });
    await keep({ axis: "security", impact: "high" });
    await keep({ axis: "security", impact: "low" });
    await keep({ axis: "components", impact: "medium" });

    expect((await statsOver(30)).impact).toEqual([
      { axis: "components", high: 0, medium: 1, low: 0 },
      { axis: "security", high: 2, medium: 0, low: 1 },
      { axis: "market", high: 0, medium: 0, low: 0 },
    ]);
  });

  it("goes by the day an item was kept, not by the day it was collected", async () => {
    await keep({}, { collectedAt: daysAgo(80), decidedAt: daysAgo(2) });
    await keep({}, { collectedAt: daysAgo(80), decidedAt: daysAgo(20) });

    expect((await statsOver(7)).impact[0]).toMatchObject({ low: 1 });
    expect((await statsOver(30)).impact[0]).toMatchObject({ low: 2 });
  });

  it("only counts what is public: kept, with a sheet, in this pack", async () => {
    // Put back in the inbox, or discarded since: the sheet stays, the item is not kept any more.
    await keep({ tags: ["flow"] }, { state: "new", decidedAt: null });
    await keep({ tags: ["flow"] }, { state: "discarded" });
    await addItem(db, PACK, { state: "retained", decidedAt: daysAgo(1) });
    await keep({ tags: ["flow"] }, {}, "other");

    const stats = await statsOver(30);

    expect(stats.impact.every(({ high, medium, low }) => high + medium + low === 0)).toBe(true);
    expect(stats.tags).toEqual({ top: [], total: 0 });
  });

  it("keeps the items of an axis the pack no longer has, after the others", async () => {
    await keep({ axis: "retired", impact: "high" });

    const { impact } = await statsOver(30);

    expect(impact.map((entry) => entry.axis)).toEqual(["components", "security", "market", "retired"]);
    expect(impact.at(-1)).toEqual({ axis: "retired", high: 1, medium: 0, low: 0 });
  });
});

describe("the most frequent tags", () => {
  it("come first, the ties in alphabetical order", async () => {
    await keep({ tags: ["flow", "apex"] });
    await keep({ tags: ["flow", "lwc"] });
    await keep({ tags: [] });

    expect((await statsOver(30)).tags).toEqual({
      top: [
        { tag: "flow", count: 2 },
        { tag: "apex", count: 1 },
        { tag: "lwc", count: 1 },
      ],
      total: 3,
    });
  });

  it("stop at ten, and say how many there are", async () => {
    for (let index = 0; index < 23; index += 1) {
      await keep({ tags: [`tag-${String(index).padStart(2, "0")}`, ...(index < 3 ? ["zebra"] : [])] });
    }

    const { tags } = await statsOver(30);

    expect(TOP_TAGS).toBe(10);
    expect(tags.top).toHaveLength(10);
    expect(tags.top[0]).toEqual({ tag: "zebra", count: 3 });
    expect(tags.top[1]).toEqual({ tag: "tag-00", count: 1 });
    expect(tags.total).toBe(24);
  });
});

describe("a bar and the selection it opens", () => {
  it("have the same number of items, for each axis, tag and period, up to the first minute of the period", async () => {
    const impacts: Impact[] = ["low", "medium", "high"];
    const axes = ["components", "security"];
    const tags = ["flow", "apex", "lwc"];
    for (let index = 0; index < 40; index += 1) {
      const age = (index * 7) % 95;
      await keep(
        { impact: impacts[index % 3], axis: axes[index % 2], tags: tags.slice(index % 3) },
        { collectedAt: daysAgo(age + 3), decidedAt: daysAgo(age) },
      );
    }
    for (const days of WINDOWS) {
      // The first instant of the period in Paris, and the one before.
      const start = startOfDay(firstDayOf(days, TODAY)).getTime();
      await keep({ tags: ["edge"] }, { decidedAt: new Date(start) });
      await keep({ tags: ["edge"] }, { decidedAt: new Date(start - 1) });
    }
    // Kept without a date: no period has it, in the selection either.
    await keep({ tags: ["undated"] }, { decidedAt: null });
    const [{ id }] = await db.select({ id: items.id }).from(items).limit(1);
    await db.update(items).set({ state: "new" }).where(eq(items.id, id));

    for (const days of WINDOWS) {
      const { impact, tags: found } = await statsOver(days);

      for (const { axis: axisId, high, medium, low } of impact) {
        expect(high + medium + low, `${axisId} over ${days} days`).toBe(await inSelection(days, { axis: axisId }));
      }
      expect(impact.reduce((sum, { high, medium, low }) => sum + high + medium + low, 0)).toBe(await inSelection(days));
      expect(found.top.map(({ tag }) => tag)).toEqual(expect.arrayContaining(["apex", "edge", "lwc"]));
      expect(found.top.map(({ tag }) => tag)).not.toContain("undated");
      for (const { tag, count } of found.top) {
        expect(count, `${tag} over ${days} days`).toBe(await inSelection(days, { tag }));
      }
    }
  });
});
