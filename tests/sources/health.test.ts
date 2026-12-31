import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { sourceStats } from "@/db/schema";
import { givesNothingNew, listSourceRecords, type SourceRecord, sourceState } from "@/sources/health";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addPack } from "../helpers/inbox";

const NOW = new Date("2027-03-15T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);
const day = (days: number) => ago(days).toISOString().slice(0, 10);

/** A feed read for 100 days, that gave an item yesterday. */
const record = (overrides: Partial<SourceRecord> = {}): SourceRecord => ({
  type: "rss",
  firstSeenAt: ago(100),
  removedAt: null,
  lastRunAt: ago(0),
  lastSuccessAt: ago(0),
  lastStatus: "ok",
  lastError: null,
  consecutiveFailures: 0,
  readSince: day(100),
  lastNewDay: day(1),
  lastGivenDay: day(1),
  ...overrides,
});
const failing = (overrides: Partial<SourceRecord> = {}) => record({ lastStatus: "error", consecutiveFailures: 4, ...overrides });

describe("sourceState, postponed", () => {
  const postponed = (overrides: Partial<SourceRecord> = {}) =>
    record({ lastStatus: "postponed", lastError: "HTTP 429", consecutiveFailures: 1, ...overrides });

  it("is a source whose site asked to wait at the last attempt, and that was read recently", () => {
    expect(sourceState(postponed({ lastSuccessAt: ago(0.5) }), NOW)).toEqual({ kind: "postponed" });
    expect(sourceState(postponed({ lastSuccessAt: ago(1.9), consecutiveFailures: 6 }), NOW).kind).toBe("postponed");
  });

  it("is down once it was not read for two days, after more than one attempt", () => {
    expect(sourceState(postponed({ lastSuccessAt: ago(2), consecutiveFailures: 2 }), NOW)).toEqual({ kind: "down", days: 2, never: false });
    expect(sourceState(postponed({ lastSuccessAt: ago(5) }), NOW).kind).toBe("postponed");
  });
});

describe("sourceState, down", () => {
  it("is down two days after the last reading, not before", () => {
    expect(sourceState(failing({ lastSuccessAt: ago(1.9) }), NOW)).toEqual({ kind: "failing" });
    expect(sourceState(failing({ lastSuccessAt: ago(2) }), NOW)).toEqual({ kind: "down", days: 2, never: false });
  });

  it("goes by the time since the last reading, not by the number of failures", () => {
    expect(sourceState(failing({ lastSuccessAt: ago(0.5), consecutiveFailures: 40 }), NOW).kind).toBe("failing");
  });

  it("is not down after a single failure that follows a break of the collection", () => {
    expect(sourceState(failing({ lastSuccessAt: ago(6), consecutiveFailures: 1 }), NOW).kind).toBe("failing");
  });

  it("counts from the day it was added when it was never read", () => {
    const never = { lastSuccessAt: null, readSince: null, lastNewDay: null, lastGivenDay: null };
    expect(sourceState(failing({ ...never, firstSeenAt: ago(1) }), NOW).kind).toBe("failing");
    expect(sourceState(failing({ ...never, firstSeenAt: ago(9) }), NOW)).toEqual({ kind: "down", days: 9, never: true });
  });

  it("comes before silent", () => {
    expect(sourceState(failing({ lastSuccessAt: ago(3), lastNewDay: day(90), lastGivenDay: day(90) }), NOW).kind).toBe("down");
  });

  it("does not concern a removed source", () => {
    expect(sourceState(failing({ lastSuccessAt: ago(30), removedAt: ago(1) }), NOW).kind).toBe("failing");
    expect(sourceState(record({ lastGivenDay: null, removedAt: ago(1) }), NOW).kind).toBe("ok");
  });
});

describe("sourceState, silent", () => {
  it("is silent sixty days after the last link, not before", () => {
    expect(sourceState(record({ lastGivenDay: day(59) }), NOW).kind).toBe("ok");
    expect(sourceState(record({ lastGivenDay: day(60) }), NOW)).toEqual({ kind: "silent", days: 60, never: false });
  });

  it("leaves a new source two weeks to give its first link", () => {
    const never = { lastNewDay: null, lastGivenDay: null };
    expect(sourceState(record({ ...never, readSince: day(13) }), NOW).kind).toBe("ok");
    expect(sourceState(record({ ...never, readSince: day(14) }), NOW)).toEqual({ kind: "silent", days: 14, never: true });
  });

  it("counts from the first reading, not from the day the source was added", () => {
    const never = { lastNewDay: null, lastGivenDay: null };
    expect(sourceState(record({ ...never, firstSeenAt: ago(90), readSince: day(2) }), NOW).kind).toBe("ok");
  });

  it("does not concern a source whose links are all set aside or duplicates", () => {
    const noisy = record({ lastNewDay: null, lastGivenDay: day(1) });
    expect(sourceState(noisy, NOW).kind).toBe("ok");
    expect(givesNothingNew(noisy)).toBe(true);
    expect(givesNothingNew(record({ lastNewDay: day(61), lastGivenDay: day(1) }))).toBe(true);
    expect(givesNothingNew(record({ lastNewDay: day(60), lastGivenDay: day(1) }))).toBe(false);
    expect(givesNothingNew(record({ lastNewDay: null, lastGivenDay: null }))).toBe(false);
  });

  it("does not concern a source of events, quiet by nature", () => {
    for (const type of ["sec-filings", "stock-move", "hn-search", "manual"] as const) {
      expect(sourceState(record({ type, lastNewDay: null, lastGivenDay: null }), NOW).kind).toBe("ok");
    }
  });

  it("does not grow while the collection is stopped", () => {
    expect(sourceState(record({ lastSuccessAt: ago(50), lastGivenDay: day(70) }), NOW).kind).toBe("ok");
  });

  it("stays silent when its last attempt failed", () => {
    const silent = failing({ lastSuccessAt: ago(0.3), lastGivenDay: day(80), consecutiveFailures: 1 });
    expect(sourceState(silent, NOW).kind).toBe("silent");
  });

  it("does not concern a source never read", () => {
    expect(sourceState(record({ lastStatus: null, lastSuccessAt: null, readSince: null, lastGivenDay: null }), NOW).kind).toBe("unread");
  });
});

describe("listSourceRecords", () => {
  let db: Db;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await closeTestDb(db);
  });

  it("reads the days from the daily statistics, for the packs asked", async () => {
    await addPack(db, "sf", [{ key: "mixed" }, { key: "noisy" }, { key: "quiet" }, { key: "unread" }]);
    await addPack(db, "other", [{ key: "feed" }]);
    await db.insert(sourceStats).values([
      { sourceId: "sf/mixed", day: "2027-01-10" },
      { sourceId: "sf/mixed", day: "2027-01-12", newCount: 2 },
      { sourceId: "sf/mixed", day: "2027-01-14", filteredCount: 1 },
      { sourceId: "sf/mixed", day: "2027-01-20" },
      { sourceId: "sf/noisy", day: "2027-01-15", duplicateCount: 3 },
      { sourceId: "sf/quiet", day: "2027-01-11" },
      { sourceId: "other/feed", day: "2027-01-11", newCount: 1 },
    ]);

    const days = (await listSourceRecords(db, ["sf"])).map((row) => [row.id, row.readSince, row.lastNewDay, row.lastGivenDay]);

    expect(days).toEqual([
      ["sf/mixed", "2027-01-10", "2027-01-12", "2027-01-14"],
      ["sf/noisy", "2027-01-15", null, "2027-01-15"],
      ["sf/quiet", "2027-01-11", null, null],
      ["sf/unread", null, null, null],
    ]);
    expect(await listSourceRecords(db, [])).toEqual([]);
  });
});
