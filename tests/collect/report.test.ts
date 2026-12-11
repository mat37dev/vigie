import { describe, expect, it } from "vitest";
import { renderReport } from "@/collect/report";
import type { CollectReport } from "@/collect/run";

const NOW = new Date("2026-12-08T12:00:00Z");

const report: CollectReport = {
  startedAt: NOW,
  finishedAt: NOW,
  sources: [
    { id: "sf/release-notes", status: "ok", fetched: 10, inserted: 4, filtered: 3, duplicates: 2, known: 6, tooOld: 1, dropped: 5 },
    { id: "sf/blog", status: "error", error: "HTTP 503 | try later", fetched: 0, inserted: 0, filtered: 0, duplicates: 0, known: 0, tooOld: 0, dropped: 0 },
  ],
};

describe("renderReport", () => {
  it("renderReport prints one row per source and a totals line", () => {
    const lines = renderReport(report, "text").split("\n");
    expect(lines).toHaveLength(4);
    expect(lines[0]).toBe("source            status  fetched  new  filtered  duplicates  known  too old  dropped  error");
    expect(lines[1]).toBe("sf/release-notes  ok           10    4         3           2      6        1        5");
    expect(lines[2]).toBe("sf/blog           error         0    0         0           0      0        0        0  HTTP 503 | try later");
    expect(lines[3]).toBe("2 sources: 1 ok, 1 failed; fetched 10, new 4, filtered 3, duplicates 2, known 6, too old 1, dropped 5");
  });

  it("renders a Markdown table and escapes pipes in errors", () => {
    const lines = renderReport(report, "markdown").split("\n");
    expect(lines[0]).toBe("| Source | Status | Fetched | New | Filtered | Duplicates | Known | Too old | Dropped | Error |");
    expect(lines[1]).toBe("| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |");
    expect(lines[2]).toBe("| sf/release-notes | ok | 10 | 4 | 3 | 2 | 6 | 1 | 5 |  |");
    expect(lines[3]).toBe("| sf/blog | error | 0 | 0 | 0 | 0 | 0 | 0 | 0 | HTTP 503 \\| try later |");
    expect(lines.at(-1)).toBe("2 sources: 1 ok, 1 failed; fetched 10, new 4, filtered 3, duplicates 2, known 6, too old 1, dropped 5");
  });

  it("prints only 0 sources for an empty report", () => {
    const empty: CollectReport = { startedAt: NOW, finishedAt: NOW, sources: [] };
    expect(renderReport(empty, "text")).toBe("0 sources");
    expect(renderReport(empty, "markdown")).toBe("0 sources");
  });
});
