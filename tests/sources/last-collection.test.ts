import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { collectRuns } from "@/db/schema";
import {
  COLLECTION_LATE_AFTER_HOURS,
  getLastCollectionAt,
  getLastSuccessfulCollectionAt,
  isCollectionLate,
} from "@/sources/last-collection";
import { closeTestDb, createTestDb } from "../helpers/db";

const HOUR_MS = 60 * 60 * 1000;
const now = new Date("2026-12-11T12:00:00Z");
const hoursAgo = (hours: number) => new Date(now.getTime() - hours * HOUR_MS);

describe("isCollectionLate", () => {
  it("is late when no run was ever recorded", () => {
    expect(isCollectionLate(null, now)).toBe(true);
  });

  it("is not late 25 hours after the last run", () => {
    expect(isCollectionLate(hoursAgo(25), now)).toBe(false);
  });

  it("is late 27 hours after the last run", () => {
    expect(isCollectionLate(hoursAgo(27), now)).toBe(true);
  });

  it("is not late at exactly the limit", () => {
    expect(isCollectionLate(hoursAgo(COLLECTION_LATE_AFTER_HOURS), now)).toBe(false);
  });

  it("is not late for a run in the future (clock skew)", () => {
    expect(isCollectionLate(new Date(now.getTime() + 5 * 60_000), now)).toBe(false);
  });
});

describe("getLastCollectionAt", () => {
  let db: Db;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await closeTestDb(db);
  });

  it("is null when no run was recorded", async () => {
    expect(await getLastCollectionAt(db)).toBeNull();
  });

  it("is the end of the most recent run", async () => {
    await db.insert(collectRuns).values([
      { startedAt: hoursAgo(30), finishedAt: hoursAgo(29.9) },
      { startedAt: hoursAgo(2), finishedAt: hoursAgo(1.9) },
      { startedAt: hoursAgo(10), finishedAt: hoursAgo(9.9) },
    ]);

    expect(await getLastCollectionAt(db)).toEqual(hoursAgo(1.9));
  });

  it("falls back to the start of a run that has no end", async () => {
    await db.insert(collectRuns).values([
      { startedAt: hoursAgo(10), finishedAt: hoursAgo(9.9) },
      { startedAt: hoursAgo(3), finishedAt: null },
    ]);

    expect(await getLastCollectionAt(db)).toEqual(hoursAgo(3));
  });
});

describe("getLastSuccessfulCollectionAt", () => {
  let db: Db;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await closeTestDb(db);
  });

  it("is null when no run succeeded", async () => {
    await db.insert(collectRuns).values([{ startedAt: hoursAgo(3), finishedAt: hoursAgo(2.9), sourcesOk: 0, sourcesFailed: 4 }]);

    expect(await getLastSuccessfulCollectionAt(db)).toBeNull();
  });

  it("skips a run that never finished and a run where every source failed", async () => {
    await db.insert(collectRuns).values([
      { startedAt: hoursAgo(20), finishedAt: hoursAgo(19.9), sourcesOk: 12 },
      // Crashed before its end was written.
      { startedAt: hoursAgo(6), finishedAt: null, sourcesOk: 0 },
      // Finished, but nothing could be read.
      { startedAt: hoursAgo(2), finishedAt: hoursAgo(1.9), sourcesOk: 0, sourcesFailed: 12 },
    ]);

    expect(await getLastSuccessfulCollectionAt(db)).toEqual(hoursAgo(19.9));
  });
});
