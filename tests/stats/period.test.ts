import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { sourceStats } from "@/db/schema";
import { todayIn } from "@/public/calendar";
import { getPublicPack } from "@/public/queries";
import { listReadjustment } from "@/sources/readjustment";
import { listTermReadjustment } from "@/sources/terms";
import { parseDay, periodBounds, readPeriod } from "@/stats/period";
import { getPackStats, getPeriodStats } from "@/stats/queries";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack } from "../helpers/inbox";

const PACK = "salesforce";
const NOW = new Date("2026-12-15T12:00:00Z");

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  await addPack(db, PACK, [{ key: "feed" }, { key: "manual", type: "manual" }]);
  await addPack(db, "other");
});

afterEach(async () => {
  await closeTestDb(db);
});

const at = (iso: string) => new Date(iso);

describe("a period", () => {
  it("covers whole days in Paris, the last one included, across a change of the clocks", () => {
    // Winter time until 28 March 2027 (UTC+1), summer time after it (UTC+2).
    expect(periodBounds({ from: "2026-12-08", to: "2027-03-28" })).toEqual({
      since: at("2026-12-07T23:00:00Z"),
      until: at("2027-03-28T22:00:00Z"),
    });
  });

  it("reads real days only", () => {
    expect(parseDay("2026-12-08")).toBe("2026-12-08");
    for (const value of ["2026-02-30", "2026-13-01", "08/12/2026", "0001-01-01", "", undefined, "2026-12-08x"]) {
      expect(parseDay(value), String(value)).toBeNull();
    }
  });

  const defaults = { start: "2026-12-08", today: "2026-12-15" };

  it("runs from the start of the watch to today when nothing is asked", () => {
    expect(readPeriod({}, defaults)).toEqual({ from: "2026-12-08", to: "2026-12-15", error: null });
    // A form sends its empty fields.
    expect(readPeriod({ from: "", to: "" }, defaults)).toEqual({ from: "2026-12-08", to: "2026-12-15", error: null });
    expect(readPeriod({ from: "2026-12-10" }, defaults)).toEqual({ from: "2026-12-10", to: "2026-12-15", error: null });
  });

  it("never runs past today", () => {
    expect(readPeriod({ from: "2026-12-10", to: "2027-06-30" }, defaults)).toEqual({ from: "2026-12-10", to: "2026-12-15", error: null });
  });

  it("refuses a day that does not exist and an end before the start, rather than exporting something else", () => {
    expect(readPeriod({ from: "2026-02-30" }, defaults).error).toBe("invalid");
    expect(readPeriod({ from: "2026-12-12", to: "2026-12-10" }, defaults).error).toBe("reversed");
    expect(readPeriod({ from: "2026-12-20" }, defaults).error).toBe("reversed");
  });

  it("falls on one day when the end asked is before the start of the watch", () => {
    expect(readPeriod({ to: "2026-12-01" }, defaults)).toEqual({ from: "2026-12-01", to: "2026-12-01", error: null });
  });
});

describe("getPeriodStats", () => {
  const packOf = async () => (await getPublicPack(db, PACK))!;

  it("counts the items collected from the first to the last day, both included, in Paris", async () => {
    const axes = ["components"];
    await addItem(db, PACK, { collectedAt: at("2026-12-07T22:59:00Z"), axes }); // 23:59 on the 7th
    await addItem(db, PACK, { collectedAt: at("2026-12-07T23:00:00Z"), axes }); // midnight on the 8th
    await addItem(db, PACK, { collectedAt: at("2026-12-10T22:59:00Z"), axes, state: "retained" }); // 23:59 on the 10th
    await addItem(db, PACK, { collectedAt: at("2026-12-09T12:00:00Z"), axes, state: "filtered" });
    await addItem(db, PACK, { collectedAt: at("2026-12-10T23:00:00Z"), axes }); // midnight on the 11th
    await addItem(db, "other", { collectedAt: at("2026-12-09T12:00:00Z"), axes });

    expect(await getPeriodStats(db, { pack: await packOf(), period: { from: "2026-12-08", to: "2026-12-10" }, now: NOW })).toEqual({
      funnel: { collected: 3, passed: 2, sorted: 1, kept: 1 },
      byAxis: [{ axis: "components", count: 2 }],
      purged: false,
    });
  });

  it("gives the figures of the trends page over the same days", async () => {
    for (const [state, day] of [["retained", 1], ["discarded", 5], ["new", 14], ["filtered", 40], ["expired", 80]] as const) {
      await addItem(db, PACK, { state, axes: ["components"], collectedAt: new Date(NOW.getTime() - day * 86_400_000) });
    }
    const pack = await packOf();
    const page = await getPackStats(db, { pack, firstCollectedAt: null, today: todayIn(NOW), days: 90, parts: ["byAxis", "funnel"] });
    const period = await getPeriodStats(db, { pack, period: { from: "2026-09-17", to: "2026-12-15" }, now: NOW });

    expect(period.funnel).toEqual(page.funnel);
    expect(period.byAxis).toEqual(page.byAxis);
    expect(period.funnel.collected).toBe(5);
  });

  it("takes what was collected from the daily statistics once the items set aside were deleted", async () => {
    // 100 days before: 40 set aside and deleted since, 2 past the filter. Then today.
    await db.insert(sourceStats).values([
      { sourceId: `${PACK}/feed`, day: "2026-09-06", newCount: 2, filteredCount: 40, duplicateCount: 7 },
      { sourceId: `${PACK}/manual`, day: "2026-12-15", newCount: 1 },
      { sourceId: `${PACK}/feed`, day: "2026-09-01", newCount: 500 },
      { sourceId: "other/feed", day: "2026-09-06", newCount: 500 },
    ]);
    await addItem(db, PACK, { collectedAt: at("2026-09-06T12:00:00Z") });
    await addItem(db, PACK, { collectedAt: at("2026-09-06T12:00:00Z"), state: "retained" });
    await addItem(db, PACK, { sourceKey: "manual", collectedAt: at("2026-12-15T10:00:00Z") });

    const stats = await getPeriodStats(db, { pack: await packOf(), period: { from: "2026-09-02", to: "2026-12-15" }, now: NOW });

    expect(stats.funnel).toEqual({ collected: 43, passed: 3, sorted: 1, kept: 1 });
    expect(stats.purged).toBe(true);
  });
});

describe("the readjustment tables over a period", () => {
  it("count the decisions and the statistics from the first to the last day, both included", async () => {
    await db.insert(sourceStats).values([
      { sourceId: `${PACK}/feed`, day: "2026-12-07", newCount: 100 },
      { sourceId: `${PACK}/feed`, day: "2026-12-08", newCount: 3, filteredCount: 2, duplicateCount: 1 },
      { sourceId: `${PACK}/feed`, day: "2026-12-10", newCount: 4 },
      { sourceId: `${PACK}/feed`, day: "2026-12-11", newCount: 100 },
    ]);
    const decided = (state: "retained" | "discarded" | "expired", iso: string) =>
      addItem(db, PACK, {
        state,
        decidedAt: at(iso),
        collectedAt: at(iso),
        alsoSeenIn: [`${PACK}/manual`],
        matchedTerms: ["lwc"],
        discardReason: state === "discarded" ? "shallow" : null,
      });
    await decided("retained", "2026-12-07T22:59:00Z"); // the evening before
    await decided("retained", "2026-12-07T23:00:00Z");
    await decided("discarded", "2026-12-10T22:59:00Z");
    await decided("expired", "2026-12-09T12:00:00Z");
    await decided("discarded", "2026-12-10T23:00:00Z"); // midnight on the day after

    const period = { from: "2026-12-08", to: "2026-12-10" };
    const [feed] = (await listReadjustment(db, PACK, period)).filter((row) => row.id === `${PACK}/feed`);
    expect(feed).toMatchObject({ collected: 10, filtered: 2, shared: 3, retained: 1, discarded: 1, expired: 1, rate: 0.5 });
    expect(feed.reasons).toMatchObject({ shallow: 1, none: 0 });

    const terms = await listTermReadjustment(db, (await getPublicPack(db, PACK))!, period);
    expect(terms.rows).toMatchObject([{ term: "lwc", retained: 1, discarded: 1, rate: 0.5 }]);
  });

  it("say what each source is, for the map of the sources", async () => {
    const rows = await listReadjustment(db, PACK, { from: "2026-12-08", to: "2026-12-10" });
    expect(rows.find((row) => row.id === `${PACK}/feed`)).toMatchObject({ lang: "en", category: "press", method: "pull", owner: "octocat" });
  });
});
