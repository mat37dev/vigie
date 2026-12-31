import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { collectRuns } from "@/db/schema";
import { listRecentRuns, RECENT_RUNS } from "@/sources/collection-runs";
import { COLLECTION_LATE_AFTER_HOURS } from "@/sources/last-collection";
import { closeTestDb, createTestDb } from "../helpers/db";

const HOUR_MS = 60 * 60 * 1000;
const now = new Date("2026-12-31T12:00:00Z");
const hoursAgo = (hours: number) => new Date(now.getTime() - hours * HOUR_MS);
/** A run that started `hours` ago and took six minutes. */
const run = (hours: number, figures: Partial<typeof collectRuns.$inferInsert> = {}) => ({
  startedAt: hoursAgo(hours),
  finishedAt: hoursAgo(hours - 0.1),
  ...figures,
});

describe("listRecentRuns", () => {
  let db: Db;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await closeTestDb(db);
  });

  it("is empty on a new database", async () => {
    expect(await listRecentRuns(db)).toEqual([]);
  });

  it("gives the figures of a single run, which no break comes before", async () => {
    await db.insert(collectRuns).values(run(2, { sourcesOk: 59, sourcesFailed: 1, itemsNew: 7, itemsFiltered: 30 }));

    expect(await listRecentRuns(db)).toEqual([
      { id: expect.any(Number), startedAt: hoursAgo(2), finished: true, ok: 59, failed: 1, added: 7, afterBreak: false },
    ]);
  });

  it("keeps the most recent runs only, from the oldest to the newest, whatever the order they were stored in", async () => {
    const hours = Array.from({ length: RECENT_RUNS + 5 }, (_, index) => index * 6 + 1);
    await db.insert(collectRuns).values(hours.map((value) => run(value, { itemsNew: value })));

    const runs = await listRecentRuns(db);

    expect(RECENT_RUNS).toBe(30);
    expect(runs.map(({ added }) => added)).toEqual(hours.slice(0, RECENT_RUNS).reverse());
  });

  it("marks a run that comes after a break of the collection, and not two runs close to each other", async () => {
    await db.insert(collectRuns).values([
      run(100, { itemsNew: 1 }),
      run(100 - COLLECTION_LATE_AFTER_HOURS - 1, { itemsNew: 2 }),
      run(50, { itemsNew: 3 }),
      // By hand, a few minutes later.
      run(49.8, { itemsNew: 4 }),
    ]);

    expect((await listRecentRuns(db)).map(({ added, afterBreak }) => [added, afterBreak])).toEqual([
      [1, false],
      [2, true],
      [3, false],
      [4, false],
    ]);
  });

  it("tells a run without an end from one that found nothing", async () => {
    await db.insert(collectRuns).values([run(9), { startedAt: hoursAgo(3), finishedAt: null }]);

    expect((await listRecentRuns(db)).map(({ finished }) => finished)).toEqual([true, false]);
  });
});
