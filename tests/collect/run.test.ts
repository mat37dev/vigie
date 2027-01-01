import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConnectorError, type Connector, type RawEntry } from "@/collect/connectors";
import { buildRows, exitCodeFor, runCollect, type CollectReport, type SourceReport } from "@/collect/run";
import { syncPacks } from "@/collect/sync";
import type { Db } from "@/db/client";
import { collectRuns, items, sourceStats, sources } from "@/db/schema";
import type { Pack } from "@/packs/schema";
import { canonicalUrl, sha256, urlHash } from "@/collect/normalize";
import { addManualItem } from "@/manual/queries";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addUser } from "../helpers/inbox";
import { makePack, makeSource } from "../helpers/packs";

const NOW = new Date("2026-12-08T12:00:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
});

afterEach(async () => {
  await closeTestDb(db);
});

function daysAgo(days: number): Date {
  return new Date(NOW.getTime() - days * DAY_MS);
}

function entry(path: string, overrides: Partial<RawEntry> = {}): RawEntry {
  return {
    url: `https://ex.com/${path}`,
    title: `LWC tip ${path}`,
    excerpt: "About components",
    publishedAt: daysAgo(1),
    ...overrides,
  };
}

function found(entries: RawEntry[], dropped = 0): { entries: RawEntry[]; dropped: number } {
  return { entries, dropped };
}

function fixed(entries: RawEntry[], dropped = 0): Connector {
  return async () => found(entries, dropped);
}

async function collect(packs: Pack[], connector: Connector, now: Date = NOW): Promise<CollectReport> {
  await syncPacks(db, packs, now);
  return runCollect(db, packs, { connectors: { rss: connector }, fetch, now: () => now });
}

async function sourceRow(id: string) {
  const [row] = await db.select().from(sources).where(eq(sources.id, id));
  return row;
}

const single = (sourceOverrides = {}) => [makePack("sf", [makeSource("a", sourceOverrides)])];

describe("runCollect", () => {
  it("a first run ignores entries older than 14 days", async () => {
    const report = await collect(
      single(),
      fixed([
        entry("recent", { publishedAt: daysAgo(2) }),
        entry("mid", { publishedAt: daysAgo(13) }),
        entry("old", { publishedAt: daysAgo(20) }),
      ]),
    );

    const [source] = report.sources;
    expect(source.inserted + source.filtered).toBe(2);
    expect(source.tooOld).toBe(1);
    expect(source.fetched).toBe(3);
    expect(await db.select().from(items)).toHaveLength(2);
  });

  it("keeps entries exactly 14 days old and entries without a date on a first run", async () => {
    const report = await collect(
      single(),
      fixed([
        entry("edge", { publishedAt: daysAgo(14) }),
        entry("undated", { publishedAt: null }),
        entry("just-over", { publishedAt: new Date(daysAgo(14).getTime() - 1) }),
      ]),
    );
    expect(report.sources[0]).toMatchObject({ inserted: 2, tooOld: 1 });
  });

  it("a later run still ignores the entries a first run found too old", async () => {
    const packs = single();
    const feed = fixed([entry("recent", { publishedAt: daysAgo(2) }), entry("old", { publishedAt: daysAgo(20) })]);
    await collect(packs, feed);
    const later = new Date(NOW.getTime() + 6 * 60 * 60 * 1000);
    const report = await runCollect(db, packs, { connectors: { rss: feed }, fetch, now: () => later });

    expect(report.sources[0]).toMatchObject({ inserted: 0, duplicates: 0, known: 1, tooOld: 1 });
    expect(await db.select().from(items)).toHaveLength(1);
  });

  it("a later run measures the age limit from the previous successful run", async () => {
    const packs = single();
    await collect(packs, fixed([entry("first")]), daysAgo(21));
    // The source was unreachable for three weeks: what it published meanwhile is still wanted.
    const report = await runCollect(db, packs, {
      connectors: {
        rss: fixed([
          entry("during-outage", { publishedAt: daysAgo(18) }),
          entry("at-the-limit", { publishedAt: daysAgo(35) }),
          entry("before-the-limit", { publishedAt: new Date(daysAgo(35).getTime() - 1) }),
        ]),
      },
      fetch,
      now: () => NOW,
    });

    expect(report.sources[0]).toMatchObject({ inserted: 2, tooOld: 1 });
    expect(await db.select().from(items)).toHaveLength(3);
  });

  it("stores the canonical url, hash, lang, dates, state and axes of an item", async () => {
    await collect(
      single({ lang: "fr" }),
      fixed([
        entry("a?utm_source=rss", {
          title: "LWC component news",
          excerpt: "short",
          publishedAt: daysAgo(3),
        }),
      ]),
    );
    const [row] = await db.select().from(items);
    expect(row).toMatchObject({
      packId: "sf",
      sourceId: "sf/a",
      url: "https://ex.com/a",
      title: "LWC component news",
      excerpt: "short",
      lang: "fr",
      publishedAt: daysAgo(3),
      collectedAt: NOW,
      state: "new",
      axes: ["components"],
    });
    expect(row.urlHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("stores the language of the text, else the one of the source, and sorts the item the same", async () => {
    const entries = [
      entry("doubt", { title: "LWC", excerpt: "" }),
      entry("english", { title: "How to test your LWC component with the new tools", excerpt: "" }),
      entry("french", { title: "Comment tester vos composants LWC avec les nouveaux outils", excerpt: "" }),
    ];
    await collect([makePack("sf", [makeSource("a", { lang: "en" })]), makePack("web", [makeSource("a", { lang: "fr" })])], fixed(entries));

    const rows = await db.select().from(items).orderBy(items.packId, items.url);
    expect(rows.map((row) => [row.packId, row.lang, row.state, row.matchedTerms])).toEqual([
      ["sf", "en", "new", ["lwc"]],
      ["sf", "en", "new", ["lwc"]],
      ["sf", "fr", "new", ["lwc"]],
      ["web", "fr", "new", ["lwc"]],
      ["web", "en", "new", ["lwc"]],
      ["web", "fr", "new", ["lwc"]],
    ]);
  });

  it("keeps the language a member chose when a source gives the link afterwards", async () => {
    await syncPacks(db, single(), NOW);
    const title = "Comment tester vos composants LWC avec les nouveaux outils";
    await addManualItem(
      db,
      { url: "https://ex.com/a", title, sourceLabel: "LinkedIn", lang: "en", pack: "sf", axis: null },
      { userId: await addUser(db, "alice"), now: daysAgo(1) },
    );
    await collect(single(), fixed([entry("a", { title, excerpt: "" })]));

    expect(await db.select().from(items)).toEqual([expect.objectContaining({ lang: "en", sourceId: "sf/manual" })]);
  });

  it("stores the format the connector gives, else the one the link tells", async () => {
    await collect(
      single({ filter: "all" }),
      fixed([
        entry("episode", { format: "podcast" }),
        { ...entry("talk"), url: "https://www.youtube.com/watch?v=abc" },
        entry("post"),
      ]),
    );
    const rows = await db.select({ url: items.url, format: items.format }).from(items).orderBy(items.url);
    expect(rows).toEqual([
      { url: "https://ex.com/episode", format: "podcast" },
      { url: "https://ex.com/post", format: "article" },
      { url: "https://www.youtube.com/watch?v=abc", format: "video" },
    ]);
  });

  it("stores an entry excluded by the pack or by its source as filtered", async () => {
    const packs = [makePack("sf", [makeSource("a", { filter: "all", exclude: ["nightly"] })])];
    packs[0].config.exclude = ["shares"];
    const report = await collect(
      packs,
      fixed([
        entry("kept", { title: "LWC component" }),
        entry("pack", { title: "LWC shares" }),
        entry("source", { title: "LWC nightly" }),
      ]),
    );
    expect(report.sources[0]).toMatchObject({ inserted: 1, filtered: 2 });
    const rows = await db
      .select({ url: items.url, state: items.state, matchedTerms: items.matchedTerms })
      .from(items)
      .orderBy(items.url);
    // An excluded item keeps the terms it matched: the exclusion won over them.
    expect(rows).toEqual([
      { url: "https://ex.com/kept", state: "new", matchedTerms: ["lwc"] },
      { url: "https://ex.com/pack", state: "filtered", matchedTerms: ["lwc"] },
      { url: "https://ex.com/source", state: "filtered", matchedTerms: ["lwc"] },
    ]);
  });

  it("promotes an item one source excluded when another source, which does not, gives it", async () => {
    const excluding = makeSource("a", { filter: "all", exclude: ["nightly"] });
    const packs = [makePack("sf", [excluding])];
    const feed = fixed([entry("x", { title: "LWC nightly" })]);
    await collect(packs, feed);
    expect((await db.select().from(items))[0].state).toBe("filtered");

    await collect([makePack("sf", [excluding, makeSource("b")])], feed);

    const rows = await db.select().from(items);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ state: "new", sourceId: "sf/b", alsoSeenIn: ["sf/a"] });
  });

  it("ignores an entry whose address cannot be made canonical", async () => {
    const report = await collect(single(), fixed([entry("ok"), entry("x", { url: "ftp://ex.com/file" })]));
    expect(report.sources[0]).toMatchObject({ fetched: 2, inserted: 1, duplicates: 0, dropped: 1 });
    expect(await db.select().from(items)).toHaveLength(1);
  });

  it("counts the entries with an unusable link as dropped, with those the connector dropped", async () => {
    const report = await collect(
      single(),
      fixed(
        [
          entry("ok"),
          entry("script", { url: "javascript:void(0)" }),
          entry("mail", { url: "mailto:someone@ex.com" }),
          entry("relative", { url: "/posts/a" }),
        ],
        2,
      ),
    );
    expect(report.sources[0]).toMatchObject({ fetched: 4, inserted: 1, filtered: 0, duplicates: 0, tooOld: 0, dropped: 5 });
    expect((await db.select().from(items)).map((row) => row.url)).toEqual(["https://ex.com/ok"]);
  });

  it("reports no dropped entry for a source that failed", async () => {
    const failing: Connector = async () => {
      throw new ConnectorError("a", "HTTP 503");
    };
    const report = await collect(single(), failing);
    expect(report.sources[0]).toMatchObject({ status: "error", dropped: 0 });
  });

  it("counts two entries with the same canonical address in one batch as one insert and one known entry", async () => {
    const report = await collect(
      single(),
      fixed([entry("a?utm_source=rss"), entry("a/")]),
    );
    expect(report.sources[0]).toMatchObject({ inserted: 1, duplicates: 0, known: 1 });
  });

  it("the same article from two sources is stored once", async () => {
    const packs = [makePack("sf", [makeSource("first"), makeSource("second")])];
    await syncPacks(db, packs, NOW);
    const connector: Connector = async (source) =>
      found(source.id === "first" ? [entry("a?utm_source=rss")] : [entry("a/")]);
    const report = await runCollect(db, packs, { connectors: { rss: connector }, fetch, now: () => NOW });

    expect(await db.select().from(items)).toHaveLength(1);
    const sum = (pick: (s: (typeof report.sources)[number]) => number) =>
      report.sources.reduce((total, s) => total + pick(s), 0);
    expect(sum((s) => s.inserted + s.filtered)).toBe(1);
    expect(sum((s) => s.duplicates)).toBe(1);
  });

  it("a failing source does not stop the others", async () => {
    const packs = [makePack("sf", [makeSource("bad"), makeSource("good")])];
    await syncPacks(db, packs, NOW);
    const connector: Connector = async (source) => {
      if (source.id === "bad") throw new ConnectorError("bad", "HTTP 503");
      return found([entry("a")]);
    };
    const report = await runCollect(db, packs, { connectors: { rss: connector }, fetch, now: () => NOW });

    expect(report.sources.map((s) => [s.id, s.status])).toEqual([
      ["sf/bad", "error"],
      ["sf/good", "ok"],
    ]);
    expect(report.sources[0].error).toBe("HTTP 503");
    const bad = await sourceRow("sf/bad");
    expect(bad).toMatchObject({ lastStatus: "error", lastError: "HTTP 503", lastRunAt: NOW, lastSuccessAt: null });
    const good = await sourceRow("sf/good");
    expect(good).toMatchObject({ lastStatus: "ok", lastError: null, lastRunAt: NOW, lastSuccessAt: NOW });
    expect(await db.select().from(items)).toHaveLength(1);
  });

  it("a database error while storing one source does not stop the others", async () => {
    const packs = [makePack("sf", [makeSource("bad"), makeSource("good")])];
    await syncPacks(db, packs, NOW);
    const connector: Connector = async (source) =>
      found(source.id === "bad" ? [entry("x", { title: null as unknown as string })] : [entry("a")]);
    const report = await runCollect(db, packs, { connectors: { rss: connector }, fetch, now: () => NOW });

    expect(report.sources.map((s) => [s.id, s.status])).toEqual([
      ["sf/bad", "error"],
      ["sf/good", "ok"],
    ]);
    const bad = await sourceRow("sf/bad");
    expect(bad).toMatchObject({ lastStatus: "error", lastRunAt: NOW, lastSuccessAt: null });
    expect(bad.lastError).toBeTruthy();
    expect(bad.lastError).not.toContain("\n");
    expect(bad.lastError!.length).toBeLessThanOrEqual(300);
    expect(report.sources[0].error).toBe(bad.lastError);
    expect(await db.select().from(items)).toHaveLength(1);
    expect(await db.select().from(collectRuns)).toHaveLength(1);
  });

  it("a source's second failure keeps its last_success_at", async () => {
    const packs = single();
    await collect(packs, fixed([entry("a")]));
    const later = new Date(NOW.getTime() + DAY_MS);
    const failing: Connector = async () => {
      throw new Error("boom\nsecond line " + "x".repeat(400));
    };
    const report = await runCollect(db, packs, { connectors: { rss: failing }, fetch, now: () => later });

    const row = await sourceRow("sf/a");
    expect(row.lastStatus).toBe("error");
    expect(row.lastRunAt).toEqual(later);
    expect(row.lastSuccessAt).toEqual(NOW);
    expect(row.lastError).not.toContain("\n");
    expect(row.lastError!.length).toBeLessThanOrEqual(300);
    expect(report.sources[0].error).toBe(row.lastError);
  });

  it("counts the failures in a row, back to zero at the first success", async () => {
    const packs = single();
    let works = false;
    const flaky: Connector = async () => {
      if (!works) throw new ConnectorError("a", "HTTP 503");
      return found([entry("a")]);
    };
    await collect(packs, flaky);
    await collect(packs, flaky);
    expect(await sourceRow("sf/a")).toMatchObject({ consecutiveFailures: 2, lastStatus: "error" });

    works = true;
    await collect(packs, flaky);
    expect(await sourceRow("sf/a")).toMatchObject({ consecutiveFailures: 0, lastStatus: "ok" });

    works = false;
    await collect(packs, flaky);
    expect(await sourceRow("sf/a")).toMatchObject({ consecutiveFailures: 1 });
  });

  it("a missing connector is reported as a source error", async () => {
    const packs = single();
    await syncPacks(db, packs, NOW);
    const report = await runCollect(db, packs, { connectors: {}, fetch, now: () => NOW });

    expect(report.sources[0]).toMatchObject({ status: "error", error: "no connector for type rss" });
    expect((await sourceRow("sf/a")).lastError).toBe("no connector for type rss");
  });

  it("running twice inserts nothing new", async () => {
    const packs = single();
    const connector = fixed([entry("a"), entry("b")]);
    const first = await collect(packs, connector);
    const second = await runCollect(db, packs, { connectors: { rss: connector }, fetch, now: () => NOW });

    expect(first.sources[0]).toMatchObject({ inserted: 2, duplicates: 0, known: 0 });
    expect(second.sources[0]).toMatchObject({ inserted: 0, filtered: 0, duplicates: 0, known: 2 });
    expect(await db.select().from(items)).toHaveLength(2);
  });

  it("two overlapping runs neither fail nor duplicate", async () => {
    const packs = [makePack("sf", [makeSource("a"), makeSource("b")])];
    await syncPacks(db, packs, NOW);
    const connector: Connector = async (source) =>
      found([entry(`${source.id}-1`), entry(`${source.id}-2`), entry("shared")]);
    const deps = { connectors: { rss: connector }, fetch, now: () => NOW };

    const [one, two] = await Promise.all([runCollect(db, packs, deps), runCollect(db, packs, deps)]);

    expect(await db.select().from(items)).toHaveLength(5);
    const reports = [...one.sources, ...two.sources];
    expect(reports.every((s) => s.status === "ok")).toBe(true);
    expect(reports.reduce((sum, s) => sum + s.inserted, 0)).toBe(5);
    // Of the 12 entries: 5 stored, 1 link that the second source saw after the first (counted once, whatever
    // the order and however many runs), and 6 that a source gave again.
    expect(reports.reduce((sum, s) => sum + s.duplicates, 0)).toBe(1);
    expect(reports.reduce((sum, s) => sum + s.known, 0)).toBe(6);
    const stats = await db.select().from(sourceStats);
    expect(stats.reduce((sum, s) => sum + s.newCount, 0)).toBe(5);
    expect(stats.reduce((sum, s) => sum + s.duplicateCount, 0)).toBe(1);
  });

  it("an item that matches no pack term is stored as filtered", async () => {
    const report = await collect(
      single(),
      fixed([entry("on-topic"), entry("off", { title: "Unrelated news", excerpt: "nothing" })]),
    );
    expect(report.sources[0]).toMatchObject({ inserted: 1, filtered: 1 });
    const rows = await db.select().from(items);
    expect(rows.map((r) => [r.title, r.state]).sort()).toEqual([
      ["LWC tip on-topic", "new"],
      ["Unrelated news", "filtered"],
    ]);
  });

  it("stores everything as new when the source filter is all", async () => {
    const report = await collect(single({ filter: "all" }), fixed([entry("off", { title: "Unrelated", excerpt: "" })]));
    expect(report.sources[0]).toMatchObject({ inserted: 1, filtered: 0 });
  });

  it("filtered items older than 90 days are deleted, their counts stay in source_stats", async () => {
    const packs = single();
    const old = daysAgo(100);
    await collect(packs, fixed([entry("off", { title: "Unrelated", excerpt: "" }), entry("on")]), old);
    expect(await db.select().from(items)).toHaveLength(2);

    await runCollect(db, packs, { connectors: { rss: fixed([]) }, fetch, now: () => NOW });

    // The other item was never sorted: it expired, and its row stays.
    const rows = await db.select().from(items);
    expect(rows.map((r) => r.state)).toEqual(["expired"]);
    const [stat] = await db.select().from(sourceStats).where(eq(sourceStats.day, "2026-08-30"));
    expect(stat).toMatchObject({ newCount: 1, filteredCount: 1 });
  });

  it("keeps filtered items collected less than 90 days ago", async () => {
    const packs = single();
    await collect(packs, fixed([entry("off", { title: "Unrelated", excerpt: "" })]), daysAgo(89));
    await runCollect(db, packs, { connectors: { rss: fixed([]) }, fetch, now: () => NOW });
    expect(await db.select().from(items)).toHaveLength(1);
  });

  it("source_stats accumulates across two runs on the same day", async () => {
    const packs = single();
    await collect(packs, fixed([entry("a"), entry("off", { title: "Unrelated", excerpt: "" })]));
    await runCollect(db, packs, {
      connectors: { rss: fixed([entry("a"), entry("b")]) },
      fetch,
      now: () => new Date("2026-12-08T20:00:00Z"),
    });

    const stats = await db.select().from(sourceStats);
    expect(stats).toHaveLength(1);
    expect(stats[0]).toMatchObject({
      sourceId: "sf/a",
      day: "2026-12-08",
      newCount: 2,
      filteredCount: 1,
      duplicateCount: 0,
    });
  });

  it("records one collect_runs row per run", async () => {
    const packs = [makePack("sf", [makeSource("bad"), makeSource("good")])];
    await syncPacks(db, packs, NOW);
    const connector: Connector = async (source) => {
      if (source.id === "bad") throw new ConnectorError("bad", "HTTP 500");
      return found([entry("a"), entry("off", { title: "Unrelated", excerpt: "" })]);
    };
    await runCollect(db, packs, { connectors: { rss: connector }, fetch, now: () => NOW });

    const runs = await db.select().from(collectRuns);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      startedAt: NOW,
      finishedAt: NOW,
      sourcesOk: 1,
      sourcesFailed: 1,
      itemsNew: 1,
      itemsFiltered: 1,
    });
  });

  it("skips removed sources and sources of packs that were not given", async () => {
    const both = [makePack("sf", [makeSource("a"), makeSource("b")]), makePack("other", [makeSource("x")])];
    await syncPacks(db, both, daysAgo(1));
    const current = [makePack("sf", [makeSource("a")])];
    await syncPacks(db, current, NOW);
    const seen: string[] = [];
    const connector: Connector = async (source) => {
      seen.push(source.id);
      return found([]);
    };
    const report = await runCollect(db, current, { connectors: { rss: connector }, fetch, now: () => NOW });

    expect(seen).toEqual(["a"]);
    expect(report.sources.map((s) => s.id)).toEqual(["sf/a"]);
  });

  it("never fetches the source of the items added by hand", async () => {
    const packs = single();
    await syncPacks(db, packs, NOW);
    const added = await addManualItem(
      db,
      { url: "https://ex.com/by-hand", title: "LWC by hand", sourceLabel: "LinkedIn", lang: "fr", pack: "sf", axis: null },
      { userId: await addUser(db, "alice"), now: daysAgo(1) },
    );
    expect(added.status).toBe("added");
    const seen: string[] = [];
    const connector: Connector = async (source) => {
      seen.push(source.id);
      return found([]);
    };
    // Even a pack built in code, which the pack schema would refuse, does not get it fetched.
    const withManual = [makePack("sf", [makeSource("a"), makeSource("manual")])];
    const report = await runCollect(db, withManual, { connectors: { rss: connector }, fetch, now: () => NOW });

    expect(seen).toEqual(["a"]);
    expect(report.sources.map((s) => s.id)).toEqual(["sf/a"]);
    expect(await sourceRow("sf/manual")).toMatchObject({ lastRunAt: null, lastStatus: null, removedAt: null });
    // A second sync and run leave its item and its source as they were.
    await collect(packs, connector);
    expect(await sourceRow("sf/manual")).toMatchObject({ lastRunAt: null, removedAt: null });
    expect(await db.select().from(items).where(eq(items.sourceId, "sf/manual"))).toHaveLength(1);
  });

  it("runs at most four sources at the same time", async () => {
    const packs = [makePack("sf", Array.from({ length: 9 }, (_, i) => makeSource(`s${i}`)))];
    await syncPacks(db, packs, NOW);
    let active = 0;
    let peak = 0;
    const connector: Connector = async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      return found([]);
    };
    const report = await runCollect(db, packs, { connectors: { rss: connector }, fetch, now: () => NOW });

    expect(peak).toBe(4);
    expect(report.sources).toHaveLength(9);
  });
});

describe("a filtered item seen again", () => {
  const OFF = { title: "Unrelated news", excerpt: "nothing" };

  /** Two sources of one pack: `press` (terms) stores the off-topic item as filtered, `all` keeps it. */
  const twoSources = () => [makePack("sf", [makeSource("press"), makeSource("all", { filter: "all", lang: "fr" })])];

  async function runOnly(packs: Pack[], sourceKey: string, entries: RawEntry[], now: Date = NOW) {
    const connector: Connector = async (source) => found(source.id === sourceKey ? entries : []);
    const report = await runCollect(db, packs, { connectors: { rss: connector }, fetch, now: () => now });
    return report.sources.find((s) => s.id === `sf/${sourceKey}`)!;
  }

  it("is promoted to new when another source of the pack returns it as passing", async () => {
    const packs = twoSources();
    await syncPacks(db, packs, NOW);
    await runOnly(packs, "press", [entry("a", { ...OFF, publishedAt: daysAgo(3) })]);
    expect((await db.select().from(items))[0]).toMatchObject({ state: "filtered", sourceId: "sf/press", axes: [] });

    const later = new Date(NOW.getTime() + 60 * 60 * 1000);
    const report = await runOnly(
      packs,
      "all",
      [entry("a", { title: "Component news", excerpt: "A new excerpt", publishedAt: daysAgo(1) })],
      later,
    );

    const rows = await db.select().from(items);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      state: "new",
      sourceId: "sf/all",
      title: "Component news",
      excerpt: "A new excerpt",
      lang: "fr",
      publishedAt: daysAgo(1),
      collectedAt: later,
      axes: ["components"],
    });
    expect(report).toMatchObject({ inserted: 1, filtered: 0, duplicates: 0, known: 0 });
    // The item moved to the source that promoted it; the one that first stored it is now the other source.
    expect(rows[0].alsoSeenIn).toEqual(["sf/press"]);
  });

  it("is promoted when the pack terms change and the same source returns it again", async () => {
    await collect(single(), fixed([entry("a", OFF)]));
    expect((await db.select().from(items))[0].state).toBe("filtered");

    const widened = [makePack("sf", [makeSource("a")], ["lwc", "unrelated"])];
    await syncPacks(db, widened, NOW);
    const report = await runCollect(db, widened, { connectors: { rss: fixed([entry("a", OFF)]) }, fetch, now: () => NOW });

    expect(report.sources[0]).toMatchObject({ inserted: 1, filtered: 0, duplicates: 0, known: 0 });
    expect((await db.select().from(items))[0]).toMatchObject({ state: "new", alsoSeenIn: [], matchedTerms: ["unrelated"] });
  });

  it("keeps the terms of an item already in the inbox when another source gives it with other ones", async () => {
    const packs = [makePack("sf", [makeSource("press"), makeSource("all", { filter: "all" })], ["lwc", "apex"])];
    await syncPacks(db, packs, NOW);
    await runOnly(packs, "press", [entry("a", { title: "LWC news", excerpt: "" }), entry("off", { title: "Gardening", excerpt: "" })]);
    await runOnly(packs, "all", [entry("a", { title: "Apex news", excerpt: "" }), entry("off", { title: "Gardening", excerpt: "" })]);

    const rows = await db.select().from(items).orderBy(items.url);
    expect(rows.map((row) => [row.state, row.sourceId, row.matchedTerms])).toEqual([
      ["new", "sf/press", ["lwc"]],
      // Let in by the source that keeps everything: no term was found.
      ["new", "sf/all", []],
    ]);
  });

  it("counts a promotion as new and an item the same source gives again as known, in the report and in source_stats", async () => {
    const packs = twoSources();
    await syncPacks(db, packs, NOW);
    await runOnly(packs, "press", [entry("promote", OFF), entry("stay", OFF)]);

    const report = await runOnly(packs, "all", [entry("promote", OFF), entry("fresh", OFF)]);
    expect(report).toMatchObject({ fetched: 2, inserted: 2, filtered: 0, duplicates: 0 });

    // "stay" is returned again as filtered by the first source: nothing changes.
    const again = await runOnly(packs, "press", [entry("stay", OFF)]);
    expect(again).toMatchObject({ inserted: 0, filtered: 0, duplicates: 0, known: 1 });

    const states = (await db.select().from(items)).map((row) => [row.url, row.state]).sort();
    expect(states).toEqual([
      ["https://ex.com/fresh", "new"],
      ["https://ex.com/promote", "new"],
      ["https://ex.com/stay", "filtered"],
    ]);
    const stats = await db.select().from(sourceStats);
    const of = (sourceId: string) => stats.find((stat) => stat.sourceId === sourceId)!;
    expect(of("sf/press")).toMatchObject({ newCount: 0, filteredCount: 2, duplicateCount: 0 });
    expect(of("sf/all")).toMatchObject({ newCount: 2, filteredCount: 0, duplicateCount: 0 });
  });

  it("is not touched when it is filtered again", async () => {
    const packs = twoSources();
    await syncPacks(db, packs, NOW);
    await runOnly(packs, "press", [entry("a", { ...OFF, title: "First title" })]);
    const [before] = await db.select().from(items);

    const later = new Date(NOW.getTime() + 60 * 60 * 1000);
    const report = await runOnly(packs, "press", [entry("a", { ...OFF, title: "Second title" })], later);

    expect(report).toMatchObject({ inserted: 0, filtered: 0, duplicates: 0, known: 1 });
    expect((await db.select().from(items))[0]).toEqual(before);
  });

  it.each(["new", "discarded", "retained"] as const)("an item that is %s is never modified", async (state) => {
    const packs = twoSources();
    await syncPacks(db, packs, NOW);
    await runOnly(packs, "all", [entry("a", { title: "Original title" })]);
    if (state !== "new") {
      await db.update(items).set({ state, decidedBy: "member", decidedAt: NOW }).where(eq(items.url, "https://ex.com/a"));
    }
    const [before] = await db.select().from(items);
    expect(before.state).toBe(state);

    const later = new Date(NOW.getTime() + 60 * 60 * 1000);
    const report = await runOnly(
      packs,
      "press",
      [entry("a", { title: "LWC changed title", excerpt: "changed" })],
      later,
    );

    // Another source of the pack gave it: one duplicate, the only change to the item is the sighting.
    expect(report).toMatchObject({ inserted: 0, filtered: 0, duplicates: 1, known: 0 });
    expect((await db.select().from(items))[0]).toEqual({ ...before, alsoSeenIn: ["sf/press"] });
  });

  it("a second run over the same feeds inserts nothing", async () => {
    const packs = twoSources();
    await syncPacks(db, packs, NOW);
    const connector: Connector = async (source) =>
      found(source.id === "press" ? [entry("a", OFF), entry("b")] : [entry("a", OFF)]);
    const deps = { connectors: { rss: connector }, fetch, now: () => NOW };

    const first = await runCollect(db, packs, deps);
    const second = await runCollect(db, packs, deps);

    expect(first.sources.reduce((sum, s) => sum + s.inserted, 0)).toBe(2);
    expect(second.sources.map((s) => [s.inserted, s.filtered])).toEqual([
      [0, 0],
      [0, 0],
    ]);
    expect((await db.select().from(items)).map((row) => row.state).sort()).toEqual(["new", "new"]);
  });
});

describe("what a duplicate is", () => {
  const twoFeeds = () => [makePack("sf", [makeSource("a"), makeSource("b")])];

  /** Run the pack with only one of its sources giving entries; runs of two sources are then ordered. */
  async function runOnly(packs: Pack[], sourceKey: string, entries: RawEntry[], now: Date = NOW) {
    const connector: Connector = async (source) => found(source.id === sourceKey ? entries : []);
    const report = await runCollect(db, packs, { connectors: { rss: connector }, fetch, now: () => now });
    return report.sources.find((s) => s.id === `sf/${sourceKey}`)!;
  }

  const statsOf = async (sourceId: string) =>
    (await db.select().from(sourceStats).where(eq(sourceStats.sourceId, sourceId)))[0];

  /** Every entry of a source is counted once: fetched = new + filtered + duplicates + known + too old + dropped. */
  const accounted = (report: SourceReport) =>
    report.inserted + report.filtered + report.duplicates + report.known + report.tooOld + report.dropped;

  it("is a link another source of the pack already gave, counted once", async () => {
    const packs = twoFeeds();
    await syncPacks(db, packs, NOW);
    expect(await runOnly(packs, "a", [entry("x")])).toMatchObject({ inserted: 1, duplicates: 0, known: 0 });

    const second = await runOnly(packs, "b", [entry("x")]);
    expect(second).toMatchObject({ inserted: 0, filtered: 0, duplicates: 1, known: 0 });
    expect(await db.select().from(items)).toMatchObject([{ sourceId: "sf/a", state: "new", alsoSeenIn: ["sf/b"] }]);
    expect(await statsOf("sf/b")).toMatchObject({ newCount: 0, filteredCount: 0, duplicateCount: 1 });
    expect(await statsOf("sf/a")).toMatchObject({ newCount: 1, duplicateCount: 0 });
  });

  it("is known, not a duplicate, when the other source gives the link again on a later run", async () => {
    const packs = twoFeeds();
    await syncPacks(db, packs, NOW);
    await runOnly(packs, "a", [entry("x")]);
    await runOnly(packs, "b", [entry("x")]);
    const [before] = await db.select().from(items);

    const later = new Date(NOW.getTime() + 6 * 60 * 60 * 1000);
    expect(await runOnly(packs, "b", [entry("x")], later)).toMatchObject({ duplicates: 0, known: 1 });
    expect(await runOnly(packs, "a", [entry("x")], later)).toMatchObject({ duplicates: 0, known: 1 });

    expect((await db.select().from(items))[0]).toEqual(before);
    expect(before.alsoSeenIn).toEqual(["sf/b"]);
    expect(await statsOf("sf/b")).toMatchObject({ duplicateCount: 1 });
    expect(await statsOf("sf/a")).toMatchObject({ duplicateCount: 0 });
  });

  it("is known when the source gives its own link again", async () => {
    const packs = twoFeeds();
    await syncPacks(db, packs, NOW);
    await runOnly(packs, "a", [entry("x")]);

    expect(await runOnly(packs, "a", [entry("x")])).toMatchObject({ inserted: 0, duplicates: 0, known: 1 });
    expect((await db.select().from(items))[0].alsoSeenIn).toEqual([]);
  });

  it("is recorded for each other source that gives the link, in the order they came", async () => {
    const packs = [makePack("sf", [makeSource("a"), makeSource("b"), makeSource("c")])];
    await syncPacks(db, packs, NOW);
    await runOnly(packs, "a", [entry("x")]);
    await runOnly(packs, "c", [entry("x")]);
    await runOnly(packs, "b", [entry("x")]);

    expect((await db.select().from(items))[0].alsoSeenIn).toEqual(["sf/c", "sf/b"]);
  });

  it("is not counted when the pack is another one", async () => {
    const packs = [makePack("sf", [makeSource("a")]), makePack("other", [makeSource("a")])];
    await syncPacks(db, packs, NOW);
    const report = await runCollect(db, packs, { connectors: { rss: fixed([entry("x")]) }, fetch, now: () => NOW });

    expect(report.sources.map((s) => [s.inserted, s.duplicates, s.known])).toEqual([
      [1, 0, 0],
      [1, 0, 0],
    ]);
  });

  it("is not counted for a promotion: the entry is new, and the sighting is recorded", async () => {
    const off = { title: "Unrelated news", excerpt: "nothing" };
    const packs = [makePack("sf", [makeSource("press"), makeSource("all", { filter: "all" })])];
    await syncPacks(db, packs, NOW);
    const first = await runOnly(packs, "press", [entry("x", off)]);
    expect(first).toMatchObject({ inserted: 0, filtered: 1 });

    const promoted = await runOnly(packs, "all", [entry("x", off)]);
    expect(promoted).toMatchObject({ inserted: 1, filtered: 0, duplicates: 0, known: 0 });
    expect(await db.select().from(items)).toMatchObject([{ state: "new", sourceId: "sf/all", alsoSeenIn: ["sf/press"] }]);
    expect(await statsOf("sf/all")).toMatchObject({ newCount: 1, filteredCount: 0, duplicateCount: 0 });
    // The first source counted it as filtered, the second as new: counters are events of a source, not distinct items.
    expect(await statsOf("sf/press")).toMatchObject({ newCount: 0, filteredCount: 1, duplicateCount: 0 });
  });

  it("after a promotion, neither source counts the link as a duplicate when it gives it again", async () => {
    const off = { title: "Unrelated news", excerpt: "nothing" };
    const packs = [makePack("sf", [makeSource("press"), makeSource("all", { filter: "all" })])];
    await syncPacks(db, packs, NOW);
    await runOnly(packs, "press", [entry("x", off)]);
    await runOnly(packs, "all", [entry("x", off)]);

    expect(await runOnly(packs, "press", [entry("x", off)])).toMatchObject({ inserted: 0, filtered: 0, duplicates: 0, known: 1 });
    expect(await runOnly(packs, "all", [entry("x", off)])).toMatchObject({ inserted: 0, filtered: 0, duplicates: 0, known: 1 });
    expect(await db.select().from(items)).toMatchObject([{ state: "new", sourceId: "sf/all", alsoSeenIn: ["sf/press"] }]);
  });

  it("a source that had sighted a filtered item and later promotes it is no longer listed as the other source", async () => {
    const off = { title: "Unrelated news", excerpt: "nothing" };
    const packs = [makePack("sf", [makeSource("press"), makeSource("blog")])];
    await syncPacks(db, packs, NOW);
    await runOnly(packs, "press", [entry("x", off)]);
    await runOnly(packs, "blog", [entry("x", off)]);
    expect(await db.select().from(items)).toMatchObject([{ state: "filtered", sourceId: "sf/press", alsoSeenIn: ["sf/blog"] }]);

    // The same link, now with a title that passes the terms of the pack.
    const promoted = await runOnly(packs, "blog", [entry("x", { title: "LWC news", excerpt: "" })]);
    expect(promoted).toMatchObject({ inserted: 1, duplicates: 0, known: 0 });
    expect(await db.select().from(items)).toMatchObject([{ state: "new", sourceId: "sf/blog", alsoSeenIn: ["sf/press"] }]);
  });

  it("accounts for every fetched entry of a mixed batch exactly once", async () => {
    const off = { title: "Unrelated news", excerpt: "nothing" };
    const packs = [makePack("sf", [makeSource("press"), makeSource("all", { filter: "all" })])];
    await syncPacks(db, packs, NOW);
    await runOnly(packs, "press", [entry("kept"), entry("off-a", off), entry("off-b", off)]);

    const report = await runOnly(packs, "all", [
      entry("kept"), // given by the other source: a duplicate
      entry("off-a", off), // filtered by the other source, passing here: promoted, counted new
      entry("fresh"), // stored
      entry("fresh/"), // the same link in the batch: known
      entry("old", { publishedAt: daysAgo(30) }), // too old
      entry("ftp", { url: "ftp://ex.com/file" }), // unusable link: dropped
    ]);

    expect(report).toMatchObject({ fetched: 6, inserted: 2, filtered: 0, duplicates: 1, known: 1, tooOld: 1, dropped: 1 });
    expect(accounted(report)).toBe(report.fetched);
    const again = await runOnly(packs, "press", [entry("kept"), entry("off-b", off), entry("fresh")]);
    expect(again).toMatchObject({ fetched: 3, inserted: 0, filtered: 0, duplicates: 1, known: 2 });
    expect(accounted(again)).toBe(again.fetched);
  });
});

describe("one transaction per source", () => {
  // A trigger of the test database refuses the write: a real constraint failure, with no mock of the driver.
  async function refuseWrite(table: "source_stats" | "sources", condition: string): Promise<void> {
    await db.execute(
      sql.raw(`create function refuse_write() returns trigger language plpgsql as $$
        begin raise exception 'write refused'; end $$`),
    );
    await db.execute(
      sql.raw(`create trigger refuse_write before insert or update on ${table}
        for each row when (${condition}) execute function refuse_write()`),
    );
  }

  const packs = () => [makePack("sf", [makeSource("bad"), makeSource("good")])];
  const connector: Connector = async (source) =>
    found(source.id === "bad" ? [entry("bad-1"), entry("bad-2")] : [entry("good-1")]);
  const deps = { connectors: { rss: connector }, fetch, now: () => NOW };

  it.each([
    ["the statistics of the source", "source_stats", "new.source_id = 'sf/bad'"],
    ["the status of the source", "sources", "new.id = 'sf/bad' and new.last_status = 'ok'"],
  ] as const)("a failed write of %s rolls back its items and leaves the other sources alone", async (_, table, when) => {
    await syncPacks(db, packs(), NOW);
    await refuseWrite(table, when);

    const report = await runCollect(db, packs(), deps);

    expect(report.sources.map((s) => [s.id, s.status, s.inserted])).toEqual([
      ["sf/bad", "error", 0],
      ["sf/good", "ok", 1],
    ]);
    expect(report.sources[0].error).toBe("write refused");
    expect((await db.select().from(items)).map((row) => row.sourceId)).toEqual(["sf/good"]);
    expect((await db.select().from(sourceStats)).map((row) => row.sourceId)).toEqual(["sf/good"]);
    expect(await sourceRow("sf/bad")).toMatchObject({ lastStatus: "error", lastError: "write refused", lastSuccessAt: null });
    expect(await sourceRow("sf/good")).toMatchObject({ lastStatus: "ok", lastSuccessAt: NOW });
    expect(await db.select().from(collectRuns)).toMatchObject([{ sourcesOk: 1, sourcesFailed: 1, itemsNew: 1 }]);

    // Nothing of the failed run was kept, so the next run stores the items as new ones.
    await db.execute(sql`drop trigger refuse_write on ${sql.raw(table)}`);
    const next = await runCollect(db, packs(), deps);
    expect(next.sources[0]).toMatchObject({ status: "ok", inserted: 2, known: 0 });
    expect(await db.select().from(items)).toHaveLength(3);
  });
});

describe("buildRows", () => {
  it("counts the entries whose address is not a usable http(s) address", () => {
    const pack = makePack("sf", [makeSource("a")]);
    const context = { pack, config: pack.sources[0], sourceId: "sf/a", now: NOW, since: NOW };
    const built = buildRows(
      [entry("ok"), entry("a", { url: "javascript:void(0)" }), entry("b", { url: "" }), entry("c", { url: "ftp://ex.com/f" })],
      context,
    );
    expect(built.rows).toHaveLength(1);
    expect(built).toMatchObject({ dropped: 3, tooOld: 0, known: 0 });
  });

  it("sorts the rows by url_hash so concurrent inserts take their locks in the same order", () => {
    const pack = makePack("sf", [makeSource("a")]);
    const context = { pack, config: pack.sources[0], sourceId: "sf/a", now: NOW, since: NOW };
    const paths = ["a", "b", "c", "d", "e", "f", "g", "h"];
    const forward = buildRows(paths.map((p) => entry(p)), context).rows;
    const backward = buildRows(paths.reverse().map((p) => entry(p)), context).rows;

    const hashes = forward.map((row) => row.urlHash);
    expect(hashes).toEqual([...hashes].sort());
    expect(backward.map((row) => row.urlHash)).toEqual(hashes);
    // The input order is not already sorted, so the assertion above is not trivially true.
    const inputHashes = ["a", "b", "c", "d", "e", "f", "g", "h"].map((p) => urlHash(canonicalUrl(`https://ex.com/${p}`)!));
    expect(inputHashes).not.toEqual([...inputHashes].sort());
  });
});

describe("exitCodeFor", () => {
  const report = (...statuses: ("ok" | "error")[]): CollectReport => ({
    startedAt: NOW,
    finishedAt: NOW,
    tidied: { filteredDeleted: 0, expired: 0, excerptsBlanked: 0 },
    sources: statuses.map((status, i) => ({
      id: `sf/s${i}`,
      status,
      fetched: 0,
      inserted: 0,
      filtered: 0,
      duplicates: 0,
      known: 0,
      tooOld: 0,
      dropped: 0,
    })),
  });

  it("returns 0 for a partial success", () => {
    expect(exitCodeFor(report("ok", "error"))).toBe(0);
  });

  it("returns 1 when every source failed", () => {
    expect(exitCodeFor(report("error", "error"))).toBe(1);
  });

  it("returns 0 when there is no source", () => {
    expect(exitCodeFor(report())).toBe(0);
  });
});

describe("links stored before the scheme, the www and the marketing parameters were ignored", () => {
  const packs = () => [makePack("sf", [makeSource("a"), makeSource("b")])];

  /** An item stored under the hash of its whole address, as before. */
  async function storedBefore(url: string, overrides: Parameters<typeof addItem>[2] = {}): Promise<number> {
    return addItem(db, "sf", { sourceKey: "a", url, urlHash: sha256(url), state: "new", ...overrides });
  }

  async function giving(urls: string[], sourceKey = "a", overrides: Partial<RawEntry> = {}): Promise<SourceReport> {
    const entries = urls.map((url) => entry("x", { url, ...overrides }));
    const report = await runCollect(db, packs(), {
      connectors: { rss: async (config) => found(config.id === sourceKey ? entries : []) },
      fetch,
      now: () => NOW,
    });
    return report.sources.find((source) => source.id === `sf/${sourceKey}`)!;
  }

  beforeEach(() => syncPacks(db, packs(), NOW));

  it("are known to their source at the next run, and take their current hash", async () => {
    const urls = ["https://www.ex.com/a", "http://ex.com/b", "https://ex.com/c?trk=1&_hsmi=2", "https://ex.com/d"];
    for (const url of urls) await storedBefore(url);

    expect(await giving(urls)).toMatchObject({ status: "ok", inserted: 0, filtered: 0, duplicates: 0, known: 4 });

    const rows = await db.select().from(items).orderBy(items.id);
    expect(rows.map((row) => row.url)).toEqual(urls);
    expect(rows.map((row) => row.urlHash)).toEqual(urls.map(urlHash));
    expect(await giving(urls)).toMatchObject({ inserted: 0, known: 4 });
  });

  it.each(["retained", "discarded", "expired"] as const)("stay %s when a source gives them again", async (state) => {
    const id = await storedBefore("https://www.ex.com/a", { state });
    expect(await giving(["https://www.ex.com/a"])).toMatchObject({ inserted: 0, known: 1 });
    expect(await db.select().from(items)).toMatchObject([{ id, state }]);
  });

  it("are duplicates for another source that gives another form of the link", async () => {
    const id = await storedBefore("https://www.ex.com/a");
    expect(await giving(["http://ex.com/a?mkt_tok=1"], "b")).toMatchObject({ inserted: 0, duplicates: 1 });
    expect(await db.select().from(items)).toMatchObject([{ id, url: "https://www.ex.com/a", alsoSeenIn: ["sf/b"] }]);
  });

  it("are still promoted when they were filtered", async () => {
    const id = await storedBefore("https://www.ex.com/a", { state: "filtered" });
    expect(await giving(["https://www.ex.com/a"])).toMatchObject({ inserted: 1 });
    expect(await db.select().from(items)).toMatchObject([{ id, state: "new" }]);
  });

  it("give the hash to the item worth keeping when two were stored, and lose none", async () => {
    await storedBefore("http://ex.com/a", { state: "filtered" });
    const kept = await storedBefore("https://www.ex.com/a", { state: "retained" });
    expect(await giving(["http://ex.com/a", "https://www.ex.com/a"])).toMatchObject({ inserted: 0, known: 2 });
    const rows = await db.select().from(items);
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.urlHash === urlHash("https://ex.com/a"))?.id).toBe(kept);
  });

  it("are left to their own pack", async () => {
    await syncPacks(db, [...packs(), makePack("web", [makeSource("a")])], NOW);
    const url = "https://www.ex.com/a";
    const other = await addItem(db, "web", { sourceKey: "a", url, urlHash: sha256(url) });
    expect(await giving([url])).toMatchObject({ inserted: 1 });
    const [row] = await db.select().from(items).where(eq(items.id, other));
    expect(row.urlHash).toBe(sha256(url));
  });

  it("two forms of a link in one batch give one item", async () => {
    expect(await giving(["http://www.ex.com/a?cmp=1", "https://ex.com/a"])).toMatchObject({ inserted: 1, known: 1 });
    expect(await db.select().from(items)).toMatchObject([{ url: "http://www.ex.com/a", urlHash: urlHash("https://ex.com/a") }]);
  });
});
