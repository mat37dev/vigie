import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAuth } from "@/auth/auth";
import { getSessionUser, type SessionUser } from "@/auth/session";
import type { Db } from "@/db/client";
import { filterSamples, type Impact, itemSheets, type ItemState, sourceStats } from "@/db/schema";
import type { DiscardReason } from "@/inbox/reasons";
import { noReasons } from "@/sources/decisions";
import { csvCell, csvDocument, csvPercentage } from "@/sources/csv";
import { readjustmentCsv, readjustmentCsvFilename, readjustmentCsvResponse, type ReadjustmentCsvTexts } from "@/sources/export";
import {
  isLowYield,
  listReadjustment,
  parseDirection,
  parseSort,
  parseWindow,
  type ReadjustmentRow,
  readjustmentCsvPath,
  readjustmentPath,
  sortReadjustment,
  windowStart,
} from "@/sources/readjustment";
import { formatScore } from "@/sources/sheets";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack } from "../helpers/inbox";

const PACK = "salesforce";
// Noon UTC on 9 December 2026: the 30-day window starts at midnight UTC on 10 November, the 90-day one on 11 September.
const NOW = new Date("2026-12-09T12:00:00Z");
const MEMBER: SessionUser = { id: "user-1", email: "member@example.com", name: "Member", handle: "member" };

const TEXTS: ReadjustmentCsvTexts = {
  source: "Source",
  collected: "Collected",
  filtered: "Set aside",
  missed: "Missed",
  shared: "Shared",
  discarded: "Discarded",
  retained: "Kept",
  expired: "Expired",
  rate: "Retention rate (%)",
  sheets: "Sheets",
  score: "Average sheet score (out of 6)",
  highImpact: "High-impact sheets (%)",
  lowYield: "Low yield",
  removed: "Removed",
  manual: "Added by hand",
  yes: "Yes",
  reasons: { "off-topic": "Off-topic", redundant: "Redundant", shallow: "Shallow", outdated: "Outdated", none: "No reason" },
  term: "Term",
  fewItems: "Few items",
  termRemoved: "Left the pack",
  unrecorded: "Not recorded",
  ungated: "No term",
};

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  await addPack(db, PACK, [
    { key: "blog", name: "Blog" },
    { key: "forum", name: "Forum" },
    { key: "old", name: "Old feed", removedAt: new Date("2026-10-01T00:00:00Z") },
    { key: "manual", name: "manual", type: "manual", owner: "" },
  ]);
  await addPack(db, "other", [{ key: "blog", name: "Blog" }]);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await closeTestDb(db);
});

async function addStats(sourceId: string, day: string, newCount: number, filteredCount: number, duplicateCount: number) {
  await db.insert(sourceStats).values({ sourceId, day, newCount, filteredCount, duplicateCount });
}

async function addDecided(sourceKey: string, state: ItemState, decidedAt: string, count = 1, packId = PACK) {
  for (let index = 0; index < count; index += 1) {
    await addItem(db, packId, { sourceKey, state, decidedAt: new Date(decidedAt), decidedBy: "user-1" });
  }
}

/** An item with a sheet that meets the first `met` criteria; kept unless another state is given. */
async function addSheet(
  sourceKey: string,
  met: number,
  impact: Impact,
  {
    packId = PACK,
    state = "retained",
    decidedAt = "2026-12-01T00:00:00Z",
    alsoSeenIn = [],
  }: { packId?: string; state?: ItemState; decidedAt?: string | null; alsoSeenIn?: string[] } = {},
) {
  const itemId = await addItem(db, packId, { sourceKey, state, decidedAt: decidedAt === null ? null : new Date(decidedAt), alsoSeenIn });
  await db.insert(itemSheets).values({
    itemId,
    summary: "Summary",
    summaryLang: "en",
    authorIdentity: met > 0,
    intention: met > 1,
    freshness: met > 2,
    evidence: met > 3,
    crossChecked: met > 4,
    relevance: met > 5,
    impact,
    impactNote: "Note",
    axis: "platform",
  });
}

function row(overrides: Partial<ReadjustmentRow> & { id: string }): ReadjustmentRow {
  return {
    name: overrides.id,
    manual: false,
    lang: "en",
    category: "press",
    method: "pull",
    owner: "octocat",
    removedAt: null,
    collected: 0,
    filtered: 0,
    missed: 0,
    shared: 0,
    discarded: 0,
    reasons: noReasons(),
    retained: 0,
    expired: 0,
    rate: null,
    sheets: 0,
    score: null,
    highImpact: 0,
    highImpactRate: null,
    lowYield: false,
    ...overrides,
  };
}

describe("windowStart", () => {
  it("starts at midnight UTC, days - 1 days before today", () => {
    expect(windowStart(30, NOW).toISOString()).toBe("2026-11-10T00:00:00.000Z");
    expect(windowStart(90, NOW).toISOString()).toBe("2026-09-11T00:00:00.000Z");
    expect(windowStart(30, new Date("2026-12-09T00:00:00Z")).toISOString()).toBe("2026-11-10T00:00:00.000Z");
    expect(windowStart(30, new Date("2026-12-09T23:59:59Z")).toISOString()).toBe("2026-11-10T00:00:00.000Z");
  });
});

describe("listReadjustment", () => {
  it("adds up the daily statistics of the window: collected is new, set aside and already known", async () => {
    await addStats(`${PACK}/blog`, "2026-11-09", 100, 100, 100); // the day before the window
    await addStats(`${PACK}/blog`, "2026-11-10", 5, 3, 2); // the first day of the window
    await addStats(`${PACK}/blog`, "2026-12-09", 1, 1, 0); // today
    await addStats("other/blog", "2026-12-01", 50, 50, 50); // another pack's source with the same key

    const rows = await listReadjustment(db, PACK, { days: 30, now: NOW });
    const blog = rows.find((candidate) => candidate.id === `${PACK}/blog`);

    expect(blog).toMatchObject({ collected: 12, filtered: 4 });
    // The 90-day window takes the day before the 30-day one too.
    const wide = await listReadjustment(db, PACK, { days: 90, now: NOW });
    expect(wide.find((candidate) => candidate.id === `${PACK}/blog`)).toMatchObject({ collected: 312, filtered: 104 });
  });

  it("counts the decisions made in the window, by their date, and the rate from them", async () => {
    await addDecided("blog", "retained", "2026-11-10T00:00:00Z"); // first instant of the window
    await addDecided("blog", "retained", "2026-11-09T23:59:59Z"); // just before
    await addDecided("blog", "discarded", "2026-12-09T11:00:00Z", 3);
    await addDecided("blog", "discarded", "2026-10-01T00:00:00Z", 5);
    // Items not decided never count.
    await addItem(db, PACK, { sourceKey: "blog", state: "new" });
    await addItem(db, PACK, { sourceKey: "blog", state: "filtered" });
    await addDecided("blog", "retained", "2026-12-01T00:00:00Z", 4, "other");

    const [blog] = (await listReadjustment(db, PACK, { days: 30, now: NOW })).filter((r) => r.id === `${PACK}/blog`);
    expect(blog).toMatchObject({ retained: 1, discarded: 3, rate: 0.25 });

    const [wide] = (await listReadjustment(db, PACK, { days: 90, now: NOW })).filter((r) => r.id === `${PACK}/blog`);
    expect(wide).toMatchObject({ retained: 2, discarded: 8, rate: 0.2 });
  });

  it("counts apart the items that expired in the window: neither discarded, nor in the rate", async () => {
    await addDecided("blog", "retained", "2026-12-01T00:00:00Z", 1);
    await addDecided("blog", "discarded", "2026-12-01T00:00:00Z", 1);
    await addDecided("blog", "expired", "2026-11-10T00:00:00Z", 8); // first instant of the window
    await addDecided("blog", "expired", "2026-11-09T23:59:59Z", 2); // just before
    await addDecided("forum", "expired", "2026-12-01T00:00:00Z", 12);
    await addStats(`${PACK}/forum`, "2026-12-01", 12, 0, 0);

    const rows = await listReadjustment(db, PACK, { days: 30, now: NOW });

    expect(rows.find((r) => r.id === `${PACK}/blog`)).toMatchObject({ retained: 1, discarded: 1, expired: 8, rate: 0.5 });
    // Nobody judged any item of this source: it has no rate, so it is not a low yield either.
    expect(rows.find((r) => r.id === `${PACK}/forum`)).toMatchObject({ discarded: 0, expired: 12, rate: null, lowYield: false });
    const wide = await listReadjustment(db, PACK, { days: 90, now: NOW });
    expect(wide.find((r) => r.id === `${PACK}/blog`)).toMatchObject({ expired: 10, rate: 0.5 });
  });

  it("counts the misses of the filter over the same window, by the date of the rescue", async () => {
    const rescues: Array<[string, string]> = [
      ["blog", "2026-11-09T23:59:59Z"], // just before the 30-day window
      ["blog", "2026-11-10T00:00:00Z"],
      ["blog", "2026-12-01T00:00:00Z"],
      ["old", "2026-12-01T00:00:00Z"],
    ];
    for (const [key, at] of rescues) {
      await db.insert(filterSamples).values({ packId: PACK, week: "2026-11-30", sourceId: `${PACK}/${key}`, rescuedAt: new Date(at) });
    }
    await db.insert(filterSamples).values({ packId: PACK, week: "2026-11-30", sourceId: `${PACK}/forum` }); // drawn, not rescued
    const missed = async (days: 30 | 90) =>
      Object.fromEntries((await listReadjustment(db, PACK, { days, now: NOW })).map((source) => [source.name, source.missed]));

    expect(await missed(30)).toEqual({ Blog: 2, Forum: 0, "Old feed": 1, manual: 0 });
    expect(await missed(90)).toEqual({ Blog: 3, Forum: 0, "Old feed": 1, manual: 0 });
  });

  it("grades the kept items of the window by their sheets: how many, the average score, the high impacts", async () => {
    await addSheet("blog", 6, "high");
    await addSheet("blog", 5, "low");
    await addSheet("blog", 5, "medium", { decidedAt: "2026-11-10T00:00:00Z" }); // first instant of the window
    await addSheet("blog", 0, "high", { decidedAt: "2026-11-09T23:59:59Z" }); // just before
    await addSheet("forum", 0, "low"); // no criterion met is a score of 0, not no score
    await addSheet("blog", 1, "high", { packId: "other" });
    await addDecided("old", "discarded", "2026-12-01T00:00:00Z");

    const rows = await listReadjustment(db, PACK, { days: 30, now: NOW });
    const of = (key: string) => rows.find((r) => r.id === `${PACK}/${key}`);

    expect(of("blog")).toMatchObject({ retained: 3, sheets: 3, highImpact: 1, score: 16 / 3, highImpactRate: 1 / 3 });
    expect(of("forum")).toMatchObject({ sheets: 1, score: 0, highImpact: 0, highImpactRate: 0 });
    expect(of("old")).toMatchObject({ sheets: 0, score: null, highImpact: 0, highImpactRate: null });
    const wide = await listReadjustment(db, PACK, { days: 90, now: NOW });
    expect(wide.find((r) => r.id === `${PACK}/blog`)).toMatchObject({ sheets: 4, score: 4, highImpact: 2, highImpactRate: 0.5 });
  });

  it("leaves out the sheet of an item put back in the inbox, or discarded since", async () => {
    await addSheet("blog", 4, "low");
    await addSheet("blog", 0, "high", { state: "new", decidedAt: null });
    await addSheet("blog", 0, "high", { state: "discarded" });

    const [blog] = (await listReadjustment(db, PACK, { days: 30, now: NOW })).filter((r) => r.id === `${PACK}/blog`);

    expect(blog).toMatchObject({ retained: 1, sheets: 1, score: 4, highImpact: 0 });
  });

  it("counts the sheet of an item several sources brought for the source it is kept under, like the kept items", async () => {
    await addSheet("blog", 6, "high", { alsoSeenIn: [`${PACK}/forum`] });

    const rows = await listReadjustment(db, PACK, { days: 30, now: NOW });

    expect(rows.find((r) => r.id === `${PACK}/blog`)).toMatchObject({ retained: 1, sheets: 1 });
    expect(rows.find((r) => r.id === `${PACK}/forum`)).toMatchObject({ retained: 0, sheets: 0, score: null });
  });

  it("splits the discarded items by reason, over the same window", async () => {
    const discard = (discardReason: DiscardReason | null, decidedAt = "2026-12-01T00:00:00Z") =>
      addItem(db, PACK, { sourceKey: "blog", state: "discarded", decidedBy: "user-1", decidedAt: new Date(decidedAt), discardReason });
    await discard("off-topic");
    await discard("off-topic");
    await discard("outdated");
    await discard(null);
    await discard("shallow", "2026-10-01T00:00:00Z"); // before the window
    await addDecided("blog", "retained", "2026-12-01T00:00:00Z");

    const rows = await listReadjustment(db, PACK, { days: 30, now: NOW });

    const blog = rows.find((r) => r.id === `${PACK}/blog`);
    expect(blog?.reasons).toEqual({ "off-topic": 2, redundant: 0, shallow: 0, outdated: 1, none: 1 });
    expect(blog?.discarded).toBe(4);
    expect(rows.find((r) => r.id === `${PACK}/forum`)?.reasons).toEqual(noReasons());
  });

  it("lists every source, removed ones with their history and the source of the items added by hand", async () => {
    await addStats(`${PACK}/old`, "2026-09-20", 4, 0, 0);
    await addDecided("old", "discarded", "2026-09-25T00:00:00Z", 2);
    // "Add a link" writes the statistics of the source of the items added by hand, one new item per link.
    await addStats(`${PACK}/manual`, "2026-12-01", 2, 0, 0);
    await addItem(db, PACK, { sourceKey: "manual", state: "retained", decidedAt: new Date("2026-12-03T00:00:00Z") });

    const rows = await listReadjustment(db, PACK, { days: 90, now: NOW });

    expect(rows.map((candidate) => candidate.id).sort()).toEqual([`${PACK}/blog`, `${PACK}/forum`, `${PACK}/manual`, `${PACK}/old`]);
    expect(rows.find((candidate) => candidate.id === `${PACK}/old`)).toMatchObject({
      removedAt: new Date("2026-10-01T00:00:00Z"),
      collected: 4,
      discarded: 2,
      rate: 0,
    });
    expect(rows.find((candidate) => candidate.id === `${PACK}/manual`)).toMatchObject({ manual: true, collected: 2, retained: 1, rate: 1 });
    // A source with nothing in the window is all zeros, without a rate.
    expect(rows.find((candidate) => candidate.id === `${PACK}/forum`)).toMatchObject({
      collected: 0,
      filtered: 0,
      discarded: 0,
      retained: 0,
      rate: null,
      lowYield: false,
    });
  });

  it("counts per source the links of the window another source of the pack also brought", async () => {
    // Blog brought it first, Forum gave it again: both count it once.
    await addItem(db, PACK, { sourceKey: "blog", collectedAt: new Date("2026-12-01T00:00:00Z"), alsoSeenIn: [`${PACK}/forum`] });
    // Forum's own link, also seen by Blog and by the removed feed.
    await addItem(db, PACK, {
      sourceKey: "forum",
      collectedAt: new Date("2026-12-02T00:00:00Z"),
      alsoSeenIn: [`${PACK}/blog`, `${PACK}/old`],
    });
    // A link only Blog brought, one before the window, and one of another pack: not counted.
    await addItem(db, PACK, { sourceKey: "blog", collectedAt: new Date("2026-12-03T00:00:00Z") });
    await addItem(db, PACK, { sourceKey: "blog", collectedAt: new Date("2026-11-01T00:00:00Z"), alsoSeenIn: [`${PACK}/forum`] });
    await addItem(db, "other", { sourceKey: "blog", collectedAt: new Date("2026-12-01T00:00:00Z"), alsoSeenIn: [`${PACK}/blog`] });

    const rows = await listReadjustment(db, PACK, { days: 30, now: NOW });

    const shared = Object.fromEntries(rows.map((candidate) => [candidate.id, candidate.shared]));
    expect(shared).toEqual({ [`${PACK}/blog`]: 2, [`${PACK}/forum`]: 2, [`${PACK}/old`]: 1, [`${PACK}/manual`]: 0 });
  });

  it("flags a source with enough entries and a low rate", async () => {
    await addStats(`${PACK}/blog`, "2026-12-01", 10, 0, 0);
    await addDecided("blog", "retained", "2026-12-02T00:00:00Z", 1);
    await addDecided("blog", "discarded", "2026-12-02T00:00:00Z", 10);

    const rows = await listReadjustment(db, PACK, { days: 30, now: NOW });

    expect(rows.find((candidate) => candidate.id === `${PACK}/blog`)?.lowYield).toBe(true);
  });
});

describe("isLowYield", () => {
  it("needs at least 10 entries collected and a rate below 10 %", () => {
    expect(isLowYield({ collected: 10, rate: 0.09 })).toBe(true);
    expect(isLowYield({ collected: 10, rate: 0 })).toBe(true);
    expect(isLowYield({ collected: 9, rate: 0 })).toBe(false);
    expect(isLowYield({ collected: 50, rate: 0.1 })).toBe(false);
    // Nothing decided is not a low yield: there is nothing to judge yet.
    expect(isLowYield({ collected: 50, rate: null })).toBe(false);
  });
});

describe("sortReadjustment", () => {
  const rows = [
    row({ id: "a", name: "Alpha", collected: 5, retained: 1, discarded: 1, rate: 0.5 }),
    row({ id: "b", name: "bravo", collected: 30, retained: 0, discarded: 6, rate: 0 }),
    row({ id: "c", name: "Charlie", collected: 8 }),
    row({ id: "d", name: "Delta", collected: 2, retained: 1, discarded: 1, rate: 0.5 }),
  ];
  const ids = (sorted: ReadjustmentRow[]) => sorted.map((candidate) => candidate.id);

  it("puts the lowest rates first by default, sources without a rate last, ties by size then name", () => {
    expect(ids(sortReadjustment(rows, "rate", "asc"))).toEqual(["b", "a", "d", "c"]);
    expect(ids(sortReadjustment(rows, "rate", "desc"))).toEqual(["a", "d", "b", "c"]);
  });

  it("sorts by a count, or by name ignoring case", () => {
    expect(ids(sortReadjustment(rows, "collected", "desc"))).toEqual(["b", "c", "a", "d"]);
    expect(ids(sortReadjustment(rows, "collected", "asc"))).toEqual(["d", "a", "c", "b"]);
    expect(ids(sortReadjustment(rows, "source", "asc"))).toEqual(["a", "b", "c", "d"]);
    expect(ids(sortReadjustment(rows, "source", "desc"))).toEqual(["d", "c", "b", "a"]);
  });

  it("sorts by the sheets with the sources without one last both ways, ties by the number of sheets", () => {
    const graded = [
      row({ id: "none", collected: 90 }),
      row({ id: "one", collected: 50, sheets: 1, score: 5, highImpact: 1, highImpactRate: 1 }),
      row({ id: "zero", collected: 9, sheets: 2, score: 0, highImpact: 0, highImpactRate: 0 }),
      row({ id: "four", collected: 7, sheets: 4, score: 5, highImpact: 4, highImpactRate: 1 }),
    ];
    for (const sort of ["score", "impact"] as const) {
      expect(ids(sortReadjustment(graded, sort, "asc")), sort).toEqual(["zero", "four", "one", "none"]);
      expect(ids(sortReadjustment(graded, sort, "desc")), sort).toEqual(["four", "one", "zero", "none"]);
    }
  });

  it("sorts by the name shown", () => {
    const named = sortReadjustment(rows, "source", "asc", (candidate) => (candidate.id === "d" ? "Aardvark" : candidate.name));
    expect(ids(named)).toEqual(["d", "a", "b", "c"]);
  });
});

describe("parameters and paths", () => {
  it("reads the window, the sort and the direction, with defaults", () => {
    expect(parseWindow("90")).toBe(90);
    expect(parseWindow("30")).toBe(30);
    expect(parseWindow("7")).toBe(30);
    expect(parseWindow(undefined)).toBe(30);
    expect(parseSort("collected")).toBe("collected");
    expect(parseSort("bogus")).toBe("rate");
    expect(parseDirection(undefined, "rate")).toBe("asc");
    expect(parseSort("score")).toBe("score");
    expect(parseSort("impact")).toBe("impact");
    expect(parseDirection(undefined, "score")).toBe("asc");
    expect(parseDirection(undefined, "impact")).toBe("asc");
    expect(parseDirection(undefined, "collected")).toBe("desc");
    expect(parseDirection("asc", "collected")).toBe("asc");
  });

  it("writes only what differs from the default", () => {
    expect(readjustmentPath("fr")).toBe("/fr/app/sources/readjustment");
    expect(readjustmentPath("en", { pack: PACK, window: 30, sort: "rate", dir: "asc" })).toBe("/en/app/sources/readjustment?pack=salesforce");
    expect(readjustmentPath("en", { pack: PACK, window: 90, sort: "collected", dir: "desc" })).toBe(
      "/en/app/sources/readjustment?pack=salesforce&window=90&sort=collected",
    );
    expect(readjustmentCsvPath("fr", { pack: PACK, window: 90, sort: "rate", dir: "desc" })).toBe(
      "/fr/app/sources/readjustment/csv?pack=salesforce&window=90&dir=desc",
    );
  });
});

describe("formatScore", () => {
  it("writes an average with one decimal in the locale, and a dash without a sheet", () => {
    expect(formatScore(16 / 3, "fr")).toBe("5,3");
    expect(formatScore(16 / 3, "en")).toBe("5.3");
    expect(formatScore(6, "fr")).toBe("6,0");
    expect(formatScore(0, "en")).toBe("0.0");
    expect(formatScore(null, "fr")).toBe("—");
  });
});

describe("CSV", () => {
  it("quotes separators, quotes and line breaks", () => {
    expect(csvCell("plain")).toBe("plain");
    expect(csvCell(12)).toBe("12");
    expect(csvCell("a, b")).toBe('"a, b"');
    expect(csvCell("a ; b")).toBe('"a ; b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell("two\nlines")).toBe('"two\nlines"');
    expect(csvCell("cr\rhere")).toBe('"cr\rhere"');
  });

  it("defuses what a spreadsheet would run as a formula", () => {
    expect(csvCell("=HYPERLINK(\"http://x\")")).toBe("\"'=HYPERLINK(\"\"http://x\"\")\"");
    expect(csvCell("+1")).toBe("'+1");
    expect(csvCell("-1")).toBe("'-1");
    expect(csvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(csvCell("\tx")).toBe("'\tx");
    // A number is written as is, and a sign inside a value is harmless.
    expect(csvCell(-1)).toBe("-1");
    expect(csvCell("a=b")).toBe("a=b");
  });

  it("writes a decimal with the comma that goes with the semicolons, so a French Excel reads a number", () => {
    expect(csvCell(5.3)).toBe("5,3");
    expect(csvCell(-0.5)).toBe("-0,5");
    // A text stays as it is.
    expect(csvCell("5.3")).toBe("5.3");
  });

  it("starts with a byte order mark, separates cells with semicolons and ends lines with CRLF", () => {
    expect(csvDocument(["A", "B"], [["1", 2]])).toBe("﻿A;B\r\n1;2\r\n");
  });

  it("writes a rate as a whole number, without the sign and the space that make it a text in a French Excel", () => {
    expect(csvPercentage(0.254)).toBe(25);
    expect(csvPercentage(0)).toBe(0);
    expect(csvPercentage(1)).toBe(100);
    expect(csvPercentage(null)).toBe("");
  });

  it("writes the shown table: names, counts, rate, flags", () => {
    const csv = readjustmentCsv(
      [
        row({ id: "x/a", name: "=evil, \"feed\"", collected: 20, filtered: 3, missed: 2, shared: 5, discarded: 9, reasons: { ...noReasons(), "off-topic": 6, none: 3 }, retained: 0, expired: 7, rate: 0, lowYield: true }),
        row({ id: "x/m", name: "manual", manual: true, collected: 2, retained: 1, rate: 1, sheets: 3, score: 16 / 3, highImpact: 1, highImpactRate: 1 / 3 }),
        row({ id: "x/o", name: "Old", removedAt: new Date("2026-10-01T10:00:00Z") }),
      ],
      {
        rows: [
          { term: "=lwc", discarded: 9, retained: 3, rate: 0.25, fewItems: false, removed: false },
          { term: "Old, term", discarded: 0, retained: 1, rate: 1, fewItems: true, removed: true },
          { term: "apex", discarded: 0, retained: 0, rate: null, fewItems: false, removed: false },
        ],
        unrecorded: 4,
        ungated: 5,
      },
      TEXTS,
    );
    expect(csv.split("\r\n")).toEqual([
      "﻿Source;Collected;Set aside;Missed;Shared;Discarded;Kept;Expired;Retention rate (%);Sheets;Average sheet score (out of 6);High-impact sheets (%);Low yield;Removed;Discarded: Off-topic;Discarded: Redundant;Discarded: Shallow;Discarded: Outdated;Discarded: No reason",
      "\"'=evil, \"\"feed\"\"\";20;3;2;5;9;0;7;0;0;;;Yes;;6;0;0;0;3",
      "Added by hand;2;0;0;0;0;1;0;100;3;5,3;33;;;0;0;0;0;0",
      "Old;0;0;0;0;0;0;0;;0;;;;2026-10-01;0;0;0;0;0",
      "",
      "Term;Discarded;Kept;Retention rate (%);Few items;Left the pack",
      "'=lwc;9;3;25;;",
      '"Old, term";0;1;100;Yes;Yes',
      "apex;0;0;;;",
      "",
      "Not recorded;4",
      "No term;5",
      "",
    ]);
  });

  it("names the file after the pack, the window and the day in Paris", () => {
    expect(readjustmentCsvFilename(PACK, 90, new Date("2026-12-09T23:30:00Z"))).toBe("vigie-salesforce-readjustment-90d-2026-12-10.csv");
  });
});

describe("readjustmentCsvResponse", () => {
  const texts = async () => TEXTS;

  it("requires a session and reads nothing without one", async () => {
    vi.stubEnv("BETTER_AUTH_SECRET", "test-only-secret-with-at-least-32-characters");
    vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
    const auth = createAuth({ db, logger: { log: () => undefined } });
    const words = vi.fn(texts);

    const response = await readjustmentCsvResponse(
      { db, getUser: () => getSessionUser(new Headers(), auth) },
      { locale: "fr", query: new URLSearchParams({ pack: PACK }), now: NOW, texts: words },
    );

    expect(response.status).toBe(303);
    expect(response.headers.get("Location")).toBe("/fr/login");
    expect(await response.text()).toBe("");
    expect(words).not.toHaveBeenCalled();
  });

  it("answers not found for an unknown pack", async () => {
    const response = await readjustmentCsvResponse(
      { db, getUser: async () => MEMBER },
      { locale: "en", query: new URLSearchParams({ pack: "nope" }), now: NOW, texts },
    );
    expect(response.status).toBe(404);
  });

  it("sends the table of the view as a UTF-8 CSV attachment", async () => {
    await addStats(`${PACK}/blog`, "2026-12-01", 12, 0, 0);
    await addDecided("blog", "discarded", "2026-12-02T00:00:00Z", 4);
    await addDecided("blog", "expired", "2026-12-02T00:00:00Z", 2);

    const response = await readjustmentCsvResponse(
      { db, getUser: async () => MEMBER },
      { locale: "en", query: new URLSearchParams({ pack: PACK, window: "90", sort: "source" }), now: NOW, texts },
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(response.headers.get("Content-Disposition")).toBe(
      'attachment; filename="vigie-salesforce-readjustment-90d-2026-12-09.csv"',
    );
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const lines = new TextDecoder().decode(bytes).split("\r\n");
    // Sorted by name as asked: Added by hand, Blog, Forum, Old feed.
    expect(lines.slice(1, 5).map((line) => line.split(";")[0])).toEqual(["Added by hand", "Blog", "Forum", "Old feed"]);
    expect(lines[2]).toBe("Blog;12;0;0;0;4;0;2;0;0;;;Yes;;0;0;0;0;4");
    // The terms of the pack follow, with nothing counted: the items above were sorted without their terms recorded.
    expect(lines.slice(6, 12)).toEqual(["Term;Discarded;Kept;Retention rate (%);Few items;Left the pack", "lwc;0;0;;;", "", "Not recorded;4", "No term;0", ""]);
  });
});
