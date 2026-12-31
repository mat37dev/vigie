import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { syncPacks } from "@/collect/sync";
import type { Db } from "@/db/client";
import { sourceStats } from "@/db/schema";
import type { Readjustment } from "@/packs/schema";
import {
  buildReadjustmentLog,
  getReadjustmentLog,
  listSourceChanges,
  type SourceChange,
} from "@/sources/readjustment-log";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack } from "../helpers/inbox";
import { makePack, makeSource } from "../helpers/packs";

const CREATED = new Date("2026-12-08T19:00:00Z");
const at = (value: string) => new Date(value);

function source(id: string, overrides: Partial<SourceChange> = {}): SourceChange {
  return { id, name: `Source ${id}`, firstSeenAt: CREATED, removedAt: null, collected: false, retained: 0, sorted: 0, ...overrides };
}

function note(date: string, pr: number): Readjustment {
  return { date, pr, summary: { fr: `Résumé ${pr}`, en: `Summary ${pr}` } };
}

const build = (sources: SourceChange[], readjustments?: Readjustment[], archivedAt: Date | null = null) =>
  buildReadjustmentLog({ sources, readjustments, archivedAt });

/** The log in short: the day, the pull requests, the sources added and removed. */
const short = (log: ReturnType<typeof build>) =>
  log.map((entry) => [
    entry.day,
    entry.notes.map((item) => item.pr),
    entry.added.map((item) => item.id),
    entry.removed.map((item) => item.id),
  ]);

describe("buildReadjustmentLog", () => {
  it("is empty for a pack without sources or whose sources never changed", () => {
    expect(build([])).toEqual([]);
    expect(build([source("a"), source("b", { firstSeenAt: at("2026-12-08T21:30:00Z") })])).toEqual([]);
  });

  it("groups the changes by day from the database alone, the newest first, the creation left out", () => {
    const log = build([
      source("a"),
      source("late", { firstSeenAt: at("2026-12-11T09:00:00Z") }),
      source("later", { firstSeenAt: at("2026-12-20T09:00:00Z") }),
      source("gone", { removedAt: at("2026-12-20T09:00:00Z") }),
    ]);

    expect(short(log)).toEqual([
      ["2026-12-20", [], ["later"], ["gone"]],
      ["2026-12-11", [], ["late"], []],
    ]);
  });

  it("counts the days in Paris", () => {
    const log = build([
      source("a"),
      // 23:30 UTC on the 10th is already the 11th in Paris; 22:30 UTC on the 8th is still the creation day.
      source("late", { firstSeenAt: at("2026-12-10T23:30:00Z") }),
      source("same-day", { firstSeenAt: at("2026-12-08T22:30:00Z") }),
    ]);

    expect(short(log)).toEqual([["2026-12-11", [], ["late"], []]]);
  });

  it("puts a change under the pull request of its day, or of up to two days before", () => {
    const changes = (day: string) => [source("a"), source("late", { firstSeenAt: at(`${day}T08:00:00Z`) })];

    expect(short(build(changes("2026-12-15"), [note("2026-12-15", 1)]))).toEqual([["2026-12-15", [1], ["late"], []]]);
    expect(short(build(changes("2026-12-17"), [note("2026-12-15", 1)]))).toEqual([["2026-12-15", [1], ["late"], []]]);
    expect(short(build(changes("2026-12-18"), [note("2026-12-15", 1)]))).toEqual([
      ["2026-12-18", [], ["late"], []],
      ["2026-12-15", [1], [], []],
    ]);
    // A pull request never explains a change that came before it.
    expect(short(build(changes("2026-12-14"), [note("2026-12-15", 1)]))).toEqual([
      ["2026-12-15", [1], [], []],
      ["2026-12-14", [], ["late"], []],
    ]);
  });

  it("prefers the closest pull request, and groups those of one day, the newest first", () => {
    const sources = [source("a"), source("gone", { removedAt: at("2026-12-16T09:00:00Z") })];

    expect(short(build(sources, [note("2026-12-15", 113), note("2026-12-14", 90), note("2026-12-15", 127)]))).toEqual([
      ["2026-12-15", [127, 113], [], ["gone"]],
      ["2026-12-14", [90], [], []],
    ]);
  });

  it("keeps a pull request that added or removed no source", () => {
    expect(build([source("a")], [note("2026-12-11", 108)])).toEqual([
      { day: "2026-12-11", notes: [{ pr: 108, summary: { fr: "Résumé 108", en: "Summary 108" } }], added: [], removed: [] },
    ]);
  });

  it("shows both the arrival and the removal of a source that came after the creation", () => {
    const log = build([
      source("a"),
      source("trial", { firstSeenAt: at("2026-12-11T09:00:00Z"), removedAt: at("2026-12-20T09:00:00Z") }),
    ]);

    expect(short(log)).toEqual([
      ["2026-12-20", [], [], ["trial"]],
      ["2026-12-11", [], ["trial"], []],
    ]);
  });

  it("does not take the archiving of the pack for a removal of its sources", () => {
    const archivedAt = at("2027-02-01T09:00:00Z");
    const log = build(
      [source("a", { removedAt: archivedAt }), source("gone", { removedAt: at("2026-12-20T09:00:00Z") })],
      undefined,
      archivedAt,
    );

    expect(short(log)).toEqual([["2026-12-20", [], [], ["gone"]]]);
  });

  it("orders the sources of a day by name", () => {
    const removedAt = at("2026-12-20T09:00:00Z");
    const log = build([source("a"), source("x", { name: "zeta", removedAt }), source("y", { name: "Émile", removedAt }), source("z", { name: "Fabre", removedAt })]);

    expect(log[0].removed.map((item) => item.name)).toEqual(["Émile", "Fabre", "zeta"]);
  });

  it("gives the last-30-day figures of a removed source, and only those", () => {
    const [entry] = build([
      source("a"),
      source("gone", { removedAt: at("2026-12-20T09:00:00Z"), collected: true, retained: 1, sorted: 4 }),
    ]);

    expect(entry.removed).toEqual([{ id: "gone", name: "Source gone", collected: true, retained: 1, sorted: 4 }]);
  });
});

describe("the log of a pack in the database", () => {
  const PACK = "salesforce";
  // 10:00 in Paris on 20 December: the last 30 days start on 21 November at midnight in Paris, 23:00 UTC the day before.
  const REMOVED = at("2026-12-20T09:00:00Z");
  let db: Db;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await closeTestDb(db);
  });

  it("counts the decisions of the 30 days up to the removal, in Paris days", async () => {
    await addPack(db, PACK, [
      { key: "kept", firstSeenAt: CREATED },
      { key: "gone", firstSeenAt: CREATED, removedAt: REMOVED, owner: "secret-owner" },
    ]);
    const decide = (state: "retained" | "discarded", decidedAt: string) =>
      addItem(db, PACK, { sourceKey: "gone", state, decidedAt: at(decidedAt), excerpt: "PRIVATE EXCERPT" });
    await decide("retained", "2026-11-20T22:59:59Z"); // the day before the window
    await decide("retained", "2026-11-20T23:00:00Z"); // its first instant
    await decide("discarded", "2026-12-01T09:00:00Z");
    await decide("discarded", "2026-12-20T09:00:00Z"); // the removal itself
    await decide("retained", "2026-12-20T09:00:01Z"); // after it
    await addItem(db, PACK, { sourceKey: "gone", state: "new" });
    await addItem(db, PACK, { sourceKey: "gone", state: "filtered" });
    await addItem(db, PACK, { sourceKey: "gone", state: "expired", decidedAt: at("2026-12-01T09:00:00Z") }); // sorted by nobody
    await addItem(db, PACK, { sourceKey: "kept", state: "retained", decidedAt: at("2026-12-01T09:00:00Z") });

    const changes = await listSourceChanges(db, PACK);

    expect(changes.find((change) => change.id === `${PACK}/gone`)).toEqual({
      id: `${PACK}/gone`,
      name: "Source gone",
      firstSeenAt: CREATED,
      removedAt: REMOVED,
      collected: false,
      retained: 1,
      sorted: 3,
    });
    expect(changes.find((change) => change.id === `${PACK}/kept`)).toMatchObject({ removedAt: null, retained: 0, sorted: 0 });
    expect(JSON.stringify(changes)).not.toMatch(/PRIVATE EXCERPT|secret-owner|example\.com/);
  });

  it("says whether the source gave anything in those 30 days", async () => {
    await addPack(db, PACK, [
      { key: "silent", removedAt: REMOVED },
      { key: "early", removedAt: REMOVED },
      { key: "zero", removedAt: REMOVED },
      { key: "unsorted", removedAt: REMOVED },
      { key: "set-aside", removedAt: REMOVED },
    ]);
    await db.insert(sourceStats).values([
      { sourceId: `${PACK}/early`, day: "2026-11-20", newCount: 5 },
      { sourceId: `${PACK}/zero`, day: "2026-12-01" },
      { sourceId: `${PACK}/unsorted`, day: "2026-11-21", newCount: 5 },
      { sourceId: `${PACK}/set-aside`, day: "2026-12-20", filteredCount: 1 },
    ]);

    const collected = Object.fromEntries((await listSourceChanges(db, PACK)).map((row) => [row.id, row.collected]));

    expect(collected).toEqual({
      [`${PACK}/silent`]: false,
      [`${PACK}/early`]: false,
      [`${PACK}/zero`]: false,
      [`${PACK}/unsorted`]: true,
      [`${PACK}/set-aside`]: true,
    });
  });

  it("leaves out the source of the items added by hand and the other packs", async () => {
    await addPack(db, PACK, [{ key: "a" }, { key: "manual", type: "manual", owner: "" }]);
    await addPack(db, "other", [{ key: "b" }]);

    expect((await listSourceChanges(db, PACK)).map((row) => row.id)).toEqual([`${PACK}/a`]);
    expect(await listSourceChanges(db, "unknown")).toEqual([]);
  });

  it("follows the real life of a pack: changed, a source back, archived, then restored", async () => {
    const readjustments = [note("2026-12-15", 113)];
    const sync = async (ids: string[], now: string) => {
      const pack = makePack(PACK, ids.map((id) => makeSource(id)));
      pack.config.readjustments = readjustments;
      await syncPacks(db, [pack], at(now));
    };
    const log = async (archivedAt: Date | null = null) =>
      short(await getReadjustmentLog(db, { id: PACK, config: { readjustments }, archivedAt }));

    await sync(["a", "b"], "2026-12-08T19:00:00Z");
    await sync(["a", "c"], "2026-12-16T09:00:00Z");
    expect(await log()).toEqual([["2026-12-15", [113], [`${PACK}/c`], [`${PACK}/b`]]]);

    // Back in the file, `b` loses its removal date: only the pull request still tells the story.
    await sync(["a", "b", "c"], "2026-12-28T09:00:00Z");
    expect(await log()).toEqual([["2026-12-15", [113], [`${PACK}/c`], []]]);

    const archivedAt = at("2027-01-10T09:00:00Z");
    await syncPacks(db, [makePack("other", [])], archivedAt);
    expect(await log(archivedAt)).toEqual([["2026-12-15", [113], [`${PACK}/c`], []]]);
  });
});
