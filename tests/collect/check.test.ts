import { describe, expect, it } from "vitest";
import { checkPack, renderCheck, summarizeCheck, type SourceCheck } from "@/collect/check";
import { ConnectorError, type Connector, type RawEntry } from "@/collect/connectors";
import { makePack, makeSource } from "../helpers/packs";

const NOW = new Date("2026-12-08T12:00:00Z");
const deps = { fetch, now: () => NOW };

function entry(title: string, publishedAt: Date | null): RawEntry {
  return { url: `https://ex.com/${encodeURIComponent(title)}`, title, excerpt: "", publishedAt };
}

describe("checkPack", () => {
  it("reports entries, newest date and the share that passes each source's own filter", async () => {
    const pack = makePack("demo", [
      makeSource("filtered", { filter: "terms" }),
      makeSource("everything", { filter: "all" }),
    ]);
    const entries = [
      entry("LWC tip", new Date("2026-12-01T00:00:00Z")),
      entry("Unrelated", new Date("2026-12-05T08:00:00Z")),
      entry("Undated lwc", null),
    ];
    const connector: Connector = async () => entries;

    const rows = await checkPack(pack, { ...deps, connectors: { rss: connector } });

    expect(rows).toEqual([
      { source: pack.sources[0], status: "ok", entries: 3, newest: new Date("2026-12-05T08:00:00Z"), passing: 2 },
      { source: pack.sources[1], status: "ok", entries: 3, newest: new Date("2026-12-05T08:00:00Z"), passing: 3 },
    ]);
  });

  it("turns a failing connector into an error row and keeps the order of the sources", async () => {
    const pack = makePack("demo", [makeSource("a"), makeSource("b"), makeSource("c")]);
    const connector: Connector = async (source) => {
      if (source.id === "b") throw new ConnectorError("b", "HTTP 404");
      if (source.id === "c") throw new Error("boom");
      return [entry("LWC tip", NOW)];
    };

    const rows = await checkPack(pack, { ...deps, connectors: { rss: connector } });

    expect(rows.map((row) => [row.source.id, row.status])).toEqual([
      ["a", "ok"],
      ["b", "error"],
      ["c", "error"],
    ]);
    expect(rows[1]).toMatchObject({ error: "HTTP 404", entries: 0, newest: null, passing: 0 });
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
      return [];
    };

    await checkPack(pack, { ...deps, connectors: { rss: connector } });

    expect(peak).toBe(4);
  });
});

describe("summarizeCheck", () => {
  function row(id: string, overrides: Partial<SourceCheck> & { lang?: "fr" | "en"; category?: "press" | "official" } = {}): SourceCheck {
    const { lang, category, ...rest } = overrides;
    return {
      source: makeSource(id, { lang: lang ?? "en", category: category ?? "press" }),
      status: "ok",
      entries: 1,
      newest: NOW,
      passing: 1,
      ...rest,
    };
  }

  it("counts ok sources, French ok sources and distinct categories among the ok sources", () => {
    const rows = [
      row("a", { lang: "fr", category: "press" }),
      row("b", { lang: "fr", category: "press" }),
      row("c", { category: "official" }),
      row("d", { status: "error", error: "HTTP 500", lang: "fr", category: "official", entries: 0, newest: null, passing: 0 }),
    ];

    expect(summarizeCheck(rows)).toEqual({ total: 4, ok: 3, frenchOk: 2, categories: ["official", "press"] });
  });

  it("handles an empty list", () => {
    expect(summarizeCheck([])).toEqual({ total: 0, ok: 0, frenchOk: 0, categories: [] });
  });
});

describe("renderCheck", () => {
  it("prints one row per source and a totals line", () => {
    const rows: SourceCheck[] = [
      {
        source: makeSource("good", { lang: "fr" }),
        status: "ok",
        entries: 50,
        newest: new Date("2026-12-05T08:00:00Z"),
        passing: 12,
      },
      { source: makeSource("bad"), status: "error", error: "HTTP 404", entries: 0, newest: null, passing: 0 },
    ];

    const lines = renderCheck(rows).split("\n");

    expect(lines[0]).toMatch(/^source\s+status\s+entries\s+newest\s+passing$/);
    expect(lines[1]).toMatch(/^good\s+ok\s+50\s+2026-12-05\s+12\/50$/);
    expect(lines[2]).toMatch(/^bad\s+error: HTTP 404\s+0\s+-\s+0\/0$/);
    expect(lines.at(-1)).toBe("2 sources: 1 ok, 1 French ok; categories among ok sources: 1 (press)");
  });
});
