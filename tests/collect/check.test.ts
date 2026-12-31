import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkPack, renderCheck, STALE_DAYS, summarizeCheck, type SourceCheck } from "@/collect/check";
import { ConnectorError, type Connector, type RawEntry } from "@/collect/connectors";
import { runCollect } from "@/collect/run";
import { syncPacks } from "@/collect/sync";
import type { Db } from "@/db/client";
import { closeTestDb, createTestDb } from "../helpers/db";
import { makePack, makeSource } from "../helpers/packs";
import type { SourceConfig } from "@/packs/schema";

const NOW = new Date("2026-12-08T12:00:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const deps = { fetch, now: () => NOW };

function daysAgo(days: number): Date {
  return new Date(NOW.getTime() - days * DAY_MS);
}

function entry(title: string, publishedAt: Date | null, overrides: Partial<RawEntry> = {}): RawEntry {
  return { url: `https://ex.com/${encodeURIComponent(title)}`, title, excerpt: "", publishedAt, ...overrides };
}

function found(entries: RawEntry[], dropped = 0): { entries: RawEntry[]; dropped: number } {
  return { entries, dropped };
}

function row(id: string, overrides: Partial<SourceCheck> & { lang?: "fr" | "en"; category?: "press" | "official" } = {}): SourceCheck {
  const { lang, category, ...rest } = overrides;
  return {
    source: makeSource(id, { lang: lang ?? "en", category: category ?? "press" }),
    status: "ok",
    entries: 1,
    newest: NOW,
    newItems: 1,
    filtered: 0,
    tooOld: 0,
    dropped: 0,
    ...rest,
  };
}

describe("checkPack", () => {
  it("reports entries, newest date and what a first collection would store", async () => {
    const pack = makePack("demo", [
      makeSource("filtered", { filter: "terms" }),
      makeSource("everything", { filter: "all" }),
    ]);
    const entries = [
      entry("LWC tip", daysAgo(7)),
      entry("Unrelated", daysAgo(3)),
      entry("Undated lwc", null),
    ];
    const connector: Connector = async () => found(entries);

    const rows = await checkPack(pack, { ...deps, connectors: { rss: connector } });

    expect(rows).toEqual([
      { source: pack.sources[0], status: "ok", entries: 3, newest: daysAgo(3), newItems: 2, filtered: 1, tooOld: 0, dropped: 0 },
      { source: pack.sources[1], status: "ok", entries: 3, newest: daysAgo(3), newItems: 3, filtered: 0, tooOld: 0, dropped: 0 },
    ]);
  });

  it("counts the entries the exclusions reject as filtered, for a source with filter all too", async () => {
    const pack = makePack("demo", [makeSource("a"), makeSource("b", { filter: "all", exclude: ["nightly"] })]);
    pack.config.exclude = ["shares"];
    const connector: Connector = async () =>
      found([entry("LWC tip", NOW), entry("LWC shares", NOW), entry("LWC nightly", NOW), entry("Unrelated", NOW)]);

    const rows = await checkPack(pack, { ...deps, connectors: { rss: connector } });

    expect(rows[0]).toMatchObject({ entries: 4, newItems: 2, filtered: 2 });
    expect(rows[1]).toMatchObject({ entries: 4, newItems: 2, filtered: 2 });
  });

  it("counts an entry older than the age limit as too old, not as new", async () => {
    const pack = makePack("demo", [makeSource("a")]);
    const connector: Connector = async () =>
      found([
        entry("LWC recent", daysAgo(2)),
        entry("LWC edge", daysAgo(14)),
        entry("LWC old", daysAgo(15)),
        entry("Unrelated old", daysAgo(40)),
      ]);

    const [checked] = await checkPack(pack, { ...deps, connectors: { rss: connector } });

    expect(checked).toMatchObject({ entries: 4, newItems: 2, filtered: 0, tooOld: 2, dropped: 0 });
    // The newest date is read from every entry, the ones the age limit refuses included.
    expect(checked.newest).toEqual(daysAgo(2));
  });

  it("normalises the links, counts duplicates out of the batch and adds the dropped entries of the connector", async () => {
    const pack = makePack("demo", [makeSource("a")]);
    const connector: Connector = async () =>
      found(
        [
          entry("LWC one", daysAgo(1), { url: "https://ex.com/a?utm_source=rss" }),
          entry("LWC two", daysAgo(1), { url: "https://ex.com/a/" }),
          entry("LWC script", daysAgo(1), { url: "javascript:void(0)" }),
          entry("LWC mail", daysAgo(1), { url: "mailto:someone@ex.com" }),
        ],
        2,
      );

    const [checked] = await checkPack(pack, { ...deps, connectors: { rss: connector } });

    expect(checked).toMatchObject({ entries: 4, newItems: 1, filtered: 0, tooOld: 0, dropped: 4 });
  });

  it("turns a failing connector into an error row and keeps the order of the sources", async () => {
    const pack = makePack("demo", [makeSource("a"), makeSource("b"), makeSource("c")]);
    const connector: Connector = async (source) => {
      if (source.id === "b") throw new ConnectorError("b", "HTTP 404");
      if (source.id === "c") throw new Error("boom");
      return found([entry("LWC tip", NOW)]);
    };

    const rows = await checkPack(pack, { ...deps, connectors: { rss: connector } });

    expect(rows.map((checked) => [checked.source.id, checked.status])).toEqual([
      ["a", "ok"],
      ["b", "error"],
      ["c", "error"],
    ]);
    expect(rows[1]).toMatchObject({ error: "HTTP 404", entries: 0, newest: null, newItems: 0, filtered: 0, tooOld: 0, dropped: 0 });
    expect(rows[2]).toMatchObject({ error: "boom" });
  });

  it("queries at most four sources at a time", async () => {
    const pack = makePack("demo", Array.from({ length: 9 }, (_, index) => makeSource(`s${index}`)));
    let running = 0;
    let peak = 0;
    const connector: Connector = async () => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      return found([]);
    };

    await checkPack(pack, { ...deps, connectors: { rss: connector } });

    expect(peak).toBe(4);
  });

  describe("stale sources", () => {
    async function statusOf(entries: RawEntry[]): Promise<SourceCheck["status"]> {
      const pack = makePack("demo", [makeSource("a")]);
      const [checked] = await checkPack(pack, { ...deps, connectors: { rss: async () => found(entries) } });
      return checked.status;
    }

    it("is a source whose most recent entry is older than 90 days", async () => {
      expect(STALE_DAYS).toBe(90);
      expect(await statusOf([entry("LWC a", daysAgo(91)), entry("LWC b", daysAgo(200))])).toBe("stale");
    });

    it("is a source where no entry has a date", async () => {
      expect(await statusOf([entry("LWC a", null), entry("LWC b", null)])).toBe("stale");
    });

    it("is not a source with a recent entry, whatever the others", async () => {
      expect(await statusOf([entry("LWC a", daysAgo(1)), entry("LWC b", daysAgo(300))])).toBe("ok");
    });

    it("is not a source whose most recent entry is exactly 90 days old", async () => {
      expect(await statusOf([entry("LWC a", daysAgo(90))])).toBe("ok");
    });

    it("is a feed without any entry", async () => {
      expect(await statusOf([])).toBe("stale");
    });

    it("is never a source of events, which is quiet by nature", async () => {
      const moves: SourceConfig = {
        id: "moves",
        name: "Share",
        type: "stock-move",
        symbol: "CRM",
        threshold: 4,
        lang: "en",
        category: "official",
        method: "pull",
        owner: "octocat",
        filter: "all",
      };
      const pack = makePack("demo", [moves]);
      const quiet = await checkPack(pack, { ...deps, connectors: { "stock-move": async () => found([]) } });
      const old = await checkPack(pack, {
        ...deps,
        connectors: { "stock-move": async () => found([entry("LWC move", daysAgo(200))]) },
      });
      expect(quiet[0]?.status).toBe("ok");
      expect(old[0]?.status).toBe("ok");
    });

    it("keeps the counts of the entries it has", async () => {
      const pack = makePack("demo", [makeSource("a")]);
      const connector: Connector = async () => found([entry("LWC a", daysAgo(100)), entry("Unrelated", daysAgo(120))]);
      const [checked] = await checkPack(pack, { ...deps, connectors: { rss: connector } });
      expect(checked).toMatchObject({ status: "stale", entries: 2, newItems: 0, filtered: 0, tooOld: 2 });
    });
  });
});

describe("checkPack and runCollect", () => {
  let db: Db;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await closeTestDb(db);
  });

  it("reports what the collector stores for the same entries on a first run", async () => {
    const pack = makePack("demo", [makeSource("a")]);
    const entries = [
      entry("LWC fresh", daysAgo(1)),
      entry("LWC edge", daysAgo(14)),
      entry("LWC old", daysAgo(15)),
      entry("Unrelated", daysAgo(2)),
      entry("Unrelated old", daysAgo(60)),
      entry("LWC undated", null),
      entry("LWC tracked", daysAgo(3), { url: "https://ex.com/tracked?utm_campaign=x" }),
      entry("LWC tracked again", daysAgo(3), { url: "https://ex.com/tracked/" }),
      entry("LWC script", daysAgo(1), { url: "javascript:void(0)" }),
      entry("LWC relative", daysAgo(1), { url: "/posts/a" }),
    ];
    const connector: Connector = async () => found(entries, 3);

    const checked = await checkPack(pack, { ...deps, connectors: { rss: connector } });
    await syncPacks(db, [pack], NOW);
    const collected = await runCollect(db, [pack], { connectors: { rss: connector }, fetch, now: () => NOW });

    expect(checked.map(({ entries: fetched, newItems, filtered, tooOld, dropped }) => ({ fetched, newItems, filtered, tooOld, dropped }))).toEqual(
      collected.sources.map(({ fetched, inserted, filtered, tooOld, dropped }) => ({
        fetched,
        newItems: inserted,
        filtered,
        tooOld,
        dropped,
      })),
    );
    // Not a trivial equality: the fixture produces something in every column.
    expect(checked[0]).toMatchObject({ entries: 10, newItems: 4, filtered: 1, tooOld: 2, dropped: 5 });
  });
});

describe("summarizeCheck", () => {
  it("counts ok sources, French ok sources and distinct categories among the ok sources", () => {
    const rows = [
      row("a", { lang: "fr", category: "press" }),
      row("b", { lang: "fr", category: "press" }),
      row("c", { category: "official" }),
      row("d", { status: "error", error: "HTTP 500", lang: "fr", category: "official", entries: 0, newest: null, newItems: 0 }),
    ];

    expect(summarizeCheck(rows)).toEqual({ total: 4, ok: 3, stale: 0, frenchOk: 2, categories: ["official", "press"] });
  });

  it("counts a stale source as ok, and counts the stale sources apart", () => {
    const rows = [
      row("a", { lang: "fr", category: "press" }),
      row("b", { lang: "fr", category: "official", status: "stale", newest: daysAgo(200) }),
      row("c", { status: "error", error: "HTTP 500", entries: 0, newest: null, newItems: 0 }),
    ];

    expect(summarizeCheck(rows)).toEqual({ total: 3, ok: 2, stale: 1, frenchOk: 2, categories: ["official", "press"] });
  });

  it("handles an empty list", () => {
    expect(summarizeCheck([])).toEqual({ total: 0, ok: 0, stale: 0, frenchOk: 0, categories: [] });
  });
});

describe("renderCheck", () => {
  it("prints one row per source and a totals line", () => {
    const rows: SourceCheck[] = [
      row("good", { lang: "fr", entries: 50, newest: new Date("2026-12-05T08:00:00Z"), newItems: 12, filtered: 30, tooOld: 6, dropped: 2 }),
      row("bad", { status: "error", error: "HTTP 404", entries: 0, newest: null, newItems: 0 }),
    ];

    const lines = renderCheck(rows).split("\n");

    expect(lines[0]).toMatch(/^source\s+status\s+entries\s+newest\s+new\s+filtered\s+too old\s+dropped$/);
    expect(lines[1]).toMatch(/^good\s+ok\s+50\s+2026-12-05\s+12\s+30\s+6\s+2$/);
    expect(lines[2]).toMatch(/^bad\s+error: HTTP 404\s+0\s+-\s+0\s+0\s+0\s+0$/);
    expect(lines.at(-1)).toBe("2 sources: 1 ok (0 stale), 1 French ok; categories among ok sources: 1 (press)");
  });

  it("shows a stale source as stale and adds the number of stale sources to the totals line", () => {
    const rows: SourceCheck[] = [
      row("fresh"),
      row("quiet", { status: "stale", newest: new Date("2026-06-01T00:00:00Z") }),
      row("undated", { status: "stale", newest: null }),
    ];

    const lines = renderCheck(rows).split("\n");

    expect(lines[2]).toMatch(/^quiet\s+stale\s+1\s+2026-06-01\s/);
    expect(lines[3]).toMatch(/^undated\s+stale\s+1\s+-\s/);
    expect(lines.at(-1)).toBe("3 sources: 3 ok (2 stale), 0 French ok; categories among ok sources: 1 (press)");
  });
});
