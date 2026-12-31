import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  isPostponed,
  isResting,
  MAX_RETRY_AFTER_HOURS,
  retryTime,
  SPACED_AFTER_FAILURES,
  SPACED_ATTEMPT_HOURS,
} from "@/collect/backoff";
import { type Connector, ConnectorError } from "@/collect/connectors";
import { renderReport } from "@/collect/report";
import { exitCodeFor, runCollect } from "@/collect/run";
import { syncPacks } from "@/collect/sync";
import type { Db } from "@/db/client";
import { collectRuns, items, sources, sourceStats } from "@/db/schema";
import { listSourceRecords, sourceState } from "@/sources/health";
import { getLastSuccessfulCollectionAt } from "@/sources/last-collection";
import { closeTestDb, createTestDb } from "../helpers/db";
import { makePack, makeSource } from "../helpers/packs";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Midnight UTC of the first simulated day. */
const START = Date.UTC(2027, 0, 4);

describe("isResting", () => {
  const at = new Date(START);
  const after = (hours: number) => new Date(START + hours * HOUR);

  it("never holds back a source before the fifth failure in a row", () => {
    expect(SPACED_AFTER_FAILURES).toBe(5);
    expect(isResting({ consecutiveFailures: 4, lastRunAt: at }, after(1))).toBe(false);
    expect(isResting({ consecutiveFailures: 5, lastRunAt: at }, after(1))).toBe(true);
  });

  it("lets it be tried again after more than a day", () => {
    expect(SPACED_ATTEMPT_HOURS).toBeGreaterThan(24);
    expect(isResting({ consecutiveFailures: 9, lastRunAt: at }, after(24))).toBe(true);
    expect(isResting({ consecutiveFailures: 9, lastRunAt: at }, after(SPACED_ATTEMPT_HOURS))).toBe(false);
  });

  it("does not hold back a source never tried, or whose last attempt is dated in the future", () => {
    expect(isResting({ consecutiveFailures: 9, lastRunAt: null }, at)).toBe(false);
    expect(isResting({ consecutiveFailures: 9, lastRunAt: after(1) }, at)).toBe(false);
  });
});

/** The runs of `days` days at 08:17, 12:17, 16:17 and 20:17 UTC; `late` gives the delay of each in minutes, null when skipped. */
function runTimes(days: number, late: (index: number) => number | null = () => 0): Date[] {
  const times: Date[] = [];
  for (let index = 0; index < days * 4; index += 1) {
    const delay = late(index);
    if (delay === null) continue;
    times.push(new Date(START + Math.floor(index / 4) * DAY + (8 + 4 * (index % 4)) * HOUR + (17 + delay) * MINUTE));
  }
  return times;
}

const hourOf = (date: Date) => date.getUTCHours() + date.getUTCMinutes() / 60;

describe("a wait the site asks for", () => {
  const now = new Date(START);
  const after = (minutes: number) => new Date(START + minutes * MINUTE);

  it("is read as seconds or as an HTTP date", () => {
    expect(retryTime("90", now)).toEqual(after(1.5));
    expect(retryTime(" 3600 ", now)).toEqual(after(60));
    expect(retryTime(after(45).toUTCString(), now)).toEqual(after(45));
  });

  it("is never longer than the limit, however absurd", () => {
    const limit = after(MAX_RETRY_AFTER_HOURS * 60);
    expect(retryTime("86400", now)).toEqual(limit);
    expect(retryTime("9".repeat(400), now)).toEqual(limit);
    expect(retryTime("Fri, 31 Dec 9999 23:59:59 GMT", now)).toEqual(limit);
  });

  it("is nothing when the header is absent, unreadable or in the past", () => {
    for (const header of [null, "", "0", "-60", "1.5", "soon", "Mon, 99 Foo 2027 10:00:00 GMT", after(-1).toUTCString(), now.toUTCString()]) {
      expect(retryTime(header, now), String(header)).toBeNull();
    }
  });

  it("holds until its time, unless it is further than the limit allows, as after a clock error", () => {
    expect(isPostponed({ retryAt: null }, now)).toBe(false);
    expect(isPostponed({ retryAt: after(1) }, now)).toBe(true);
    expect(isPostponed({ retryAt: now }, now)).toBe(false);
    expect(isPostponed({ retryAt: after(MAX_RETRY_AFTER_HOURS * 60 + 1) }, now)).toBe(false);
  });
});

describe("the attempts over several days", () => {
  let db: Db;
  const packs = [makePack("sf", [makeSource("shaky"), makeSource("steady")])];

  beforeEach(async () => {
    db = await createTestDb();
    await syncPacks(db, packs, new Date(START));
  });

  afterEach(async () => {
    await closeTestDb(db);
  });

  /**
   * Runs the collector at each time. `sf/shaky` fails when `isDown` says so and otherwise gives one item a day, kept
   * in its feed for a week; a failure comes with `retryAfter`, if any; `sf/steady` always works. Returns the times `sf/shaky` was tried, and what was seen.
   */
  async function simulate(times: Date[], isDown: (at: Date) => boolean, retryAfter: string | null = null) {
    const attempts: { at: Date; ok: boolean }[] = [];
    const states: { at: Date; kind: string }[] = [];
    for (const now of times) {
      const connector: Connector = async (source) => {
        if (source.id === "steady") return { entries: [], dropped: 0 };
        const ok = !isDown(now);
        attempts.push({ at: now, ok });
        if (!ok) throw new ConnectorError("shaky", "HTTP 503", retryTime(retryAfter, now));
        const today = Math.floor((now.getTime() - START) / DAY);
        const entries = Array.from({ length: 7 }, (_, index) => today - index)
          .filter((day) => day >= 0)
          .map((day) => ({
            url: `https://ex.com/day-${day}`,
            title: `LWC of day ${day}`,
            excerpt: "",
            publishedAt: new Date(START + day * DAY),
          }));
        return { entries, dropped: 0 };
      };
      const report = await runCollect(db, packs, { connectors: { rss: connector }, fetch, now: () => now });
      expect(report.sources.map((source) => source.id)).toEqual(["sf/shaky", "sf/steady"]);
      const [shaky] = await listSourceRecords(db, ["sf"]);
      states.push({ at: now, kind: sourceState(shaky, now).kind });
    }
    return { attempts, states };
  }

  const shakyRow = async () => (await db.select().from(sources).where(eq(sources.id, "sf/shaky")))[0];

  it("an outage every morning never spaces the attempts, and never counts as an outage of two days", async () => {
    const times = runTimes(10);
    const { attempts, states } = await simulate(times, (at) => hourOf(at) < 10);

    expect(attempts).toHaveLength(times.length);
    expect(states.map((state) => state.kind)).not.toContain("down");
    expect((await shakyRow()).consecutiveFailures).toBe(0);
    expect(await db.select().from(items)).toHaveLength(10);
  });

  it("an outage every morning that asks to wait for a day costs no other run of the day, even a late one", async () => {
    // Up to 110 minutes late, as on GitHub: two runs in a row are then a little more than two hours apart.
    const times = runTimes(10, (index) => (index * 37) % 111);
    const { attempts, states } = await simulate(times, (at) => hourOf(at) < 10, "86400");

    expect(attempts).toHaveLength(times.length);
    expect(attempts.some((attempt) => !attempt.ok)).toBe(true);
    expect(new Set(states.map((state) => state.kind))).toEqual(new Set(["ok", "postponed"]));
    expect(await db.select().from(items)).toHaveLength(10);
  });

  it("a source spaced while it is down every morning is tried at another time of day, and read again", async () => {
    // Down for good until the morning of the third day, so its last attempts fall in the morning, then every morning.
    const down = (at: Date) => at.getTime() < START + 2 * DAY + 10 * HOUR || hourOf(at) < 10;
    const { attempts } = await simulate(runTimes(8), down);

    const spaced = attempts.slice(SPACED_AFTER_FAILURES - 1);
    // The fifth failure is at 08:17; a wait of 24 hours would keep every later attempt at 08:17.
    expect(spaced.slice(0, 2).map(({ at, ok }) => [at.toISOString().slice(5, 16), ok])).toEqual([
      ["01-05T08:17", false],
      ["01-06T12:17", true],
    ]);
    expect((await shakyRow()).consecutiveFailures).toBe(0);
  });

  it("the attempts go round the clock whatever the delays and the skipped runs", async () => {
    // A fixed, uneven pattern: up to 110 minutes late, and about one run in three skipped, as on GitHub.
    const late = (index: number) => ((index * 7) % 10 < 3 ? null : (index * 37) % 111);
    for (const outage of [[0, 12], [6, 16], [12, 24]] as const) {
      const { attempts } = await simulate(
        runTimes(12, late),
        (at) => at.getTime() < START + 4 * DAY || (hourOf(at) >= outage[0] && hourOf(at) < outage[1]),
      );
      const failures = attempts.slice(0, attempts.findIndex((attempt) => attempt.ok));
      for (let index = SPACED_AFTER_FAILURES; index < failures.length; index += 1) {
        const gap = failures[index].at.getTime() - failures[index - 1].at.getTime();
        expect(gap).toBeGreaterThan(DAY);
      }
      // Never stuck: it is read again, though it stays down for half of each day after the total outage.
      expect(attempts.some((attempt) => attempt.ok), `down from ${outage[0]} to ${outage[1]}`).toBe(true);

      await closeTestDb(db);
      db = await createTestDb();
      await syncPacks(db, packs, new Date(START));
    }
  });

  it("a total outage is flagged after two days, tried once a day, and leaves no gap once it ends", async () => {
    const { attempts, states } = await simulate(runTimes(9), (at) => at.getTime() >= START + DAY && at.getTime() < START + 6 * DAY);

    const flagged = states.filter((state) => state.kind === "down").map((state) => state.at);
    // Last read on the first day at 20:17, so two days later at the same time, though it was not tried then.
    expect(flagged[0].toISOString()).toBe("2027-01-06T20:17:00.000Z");
    const failed = attempts.filter((attempt) => !attempt.ok);
    // Five attempts in a row, then one a day at most until the sixth day.
    expect(failed.length).toBeLessThanOrEqual(SPACED_AFTER_FAILURES + 4);

    const back = attempts.find((attempt) => attempt.ok && attempt.at.getTime() >= START + 6 * DAY)!;
    expect(back.at.getTime()).toBeLessThan(START + 6 * DAY + 1.5 * DAY);
    // From then on it is tried at every run again, and what it published during the outage is stored.
    expect(attempts.filter((attempt) => attempt.at > back.at)).toHaveLength(runTimes(9).filter((at) => at > back.at).length);
    expect(states.at(-1)?.kind).toBe("ok");
    expect(await db.select().from(items)).toHaveLength(9);
  });

  it("a feed deleted by its publisher costs one attempt a day, stays flagged, and never counts as read", async () => {
    const times = runTimes(20);
    const { attempts, states } = await simulate(times, () => true);

    expect(attempts.length).toBeGreaterThan(15);
    expect(attempts.length).toBeLessThanOrEqual(SPACED_AFTER_FAILURES + 19);
    expect(states.map((state) => state.kind)).not.toContain("ok");
    expect(states.slice(8).every((state) => state.kind === "down")).toBe(true);
    expect((await shakyRow()).consecutiveFailures).toBe(attempts.length);

    const runs = await db.select().from(collectRuns);
    expect(runs.every((run) => run.sourcesOk === 1)).toBe(true);
    expect(runs.reduce((total, run) => total + run.sourcesFailed, 0)).toBe(attempts.length);
    expect((await db.select().from(sourceStats)).every((row) => row.sourceId === "sf/steady")).toBe(true);
  });
});

describe("a run that skips a source", () => {
  let db: Db;
  const NOW = new Date(START + 12 * HOUR);
  const LAST = new Date(NOW.getTime() - 4 * HOUR);

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await closeTestDb(db);
  });

  async function run(ids: string[], resting: string[]) {
    const packs = [makePack("sf", ids.map((id) => makeSource(id)))];
    await syncPacks(db, packs, new Date(START));
    for (const id of resting) {
      await db
        .update(sources)
        .set({ consecutiveFailures: 7, lastRunAt: LAST, lastStatus: "error", lastError: "HTTP 404" })
        .where(eq(sources.id, `sf/${id}`));
    }
    const rss: Connector = async () => ({ entries: [], dropped: 0 });
    return runCollect(db, packs, { connectors: { rss }, fetch, now: () => NOW });
  }

  it("leaves its row as it was and reports it apart", async () => {
    const report = await run(["gone", "good"], ["gone"]);

    expect(report.sources).toMatchObject([
      { id: "sf/gone", status: "skipped", error: "HTTP 404", fetched: 0 },
      { id: "sf/good", status: "ok" },
    ]);
    const [gone] = await db.select().from(sources).where(eq(sources.id, "sf/gone"));
    expect(gone).toMatchObject({ consecutiveFailures: 7, lastRunAt: LAST, lastStatus: "error", lastSuccessAt: null });
    expect(await db.select().from(collectRuns)).toMatchObject([{ sourcesOk: 1, sourcesFailed: 0 }]);
    expect(exitCodeFor(report)).toBe(0);
    expect(renderReport(report, "text").split("\n").at(-1)).toMatch(/^2 sources: 1 ok, 0 failed, 1 skipped; fetched 0/);
  });

  it("is not a successful collection when every source is skipped", async () => {
    const report = await run(["gone"], ["gone"]);

    expect(exitCodeFor(report)).toBe(1);
    expect(await getLastSuccessfulCollectionAt(db)).toBeNull();
  });
});

describe("the streak and the pack files", () => {
  let db: Db;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await closeTestDb(db);
  });

  it("is kept by a sync, and starts again when the address changes or the source comes back", async () => {
    const pack = (url?: string) => [makePack("sf", [makeSource("a", url ? { url } : {}), makeSource("b")])];
    const streak = async () => (await db.select().from(sources).where(eq(sources.id, "sf/a")))[0].consecutiveFailures;
    const fail = () => db.update(sources).set({ consecutiveFailures: 6 }).where(eq(sources.id, "sf/a"));
    const now = new Date(START);

    await syncPacks(db, pack(), now);
    await fail();
    await syncPacks(db, pack(), now);
    expect(await streak()).toBe(6);

    await syncPacks(db, pack("https://a.example.com/new.xml"), now);
    expect(await streak()).toBe(0);

    await fail();
    await syncPacks(db, [makePack("sf", [makeSource("b")])], now);
    expect(await streak()).toBe(6);
    await syncPacks(db, pack("https://a.example.com/new.xml"), now);
    expect(await streak()).toBe(0);
  });
});
