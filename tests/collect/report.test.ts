import { describe, expect, it } from "vitest";
import { renderReport } from "@/collect/report";
import type { CollectReport } from "@/collect/run";

const NOW = new Date("2026-12-08T12:00:00Z");

const report: CollectReport = {
  startedAt: NOW,
  finishedAt: NOW,
  tidied: { filteredDeleted: 0, expired: 0, excerptsBlanked: 0 },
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
    const empty: CollectReport = { startedAt: NOW, finishedAt: NOW, sources: [], tidied: report.tidied };
    expect(renderReport(empty, "text")).toBe("0 sources");
    expect(renderReport(empty, "markdown")).toBe("0 sources");
  });

  it("ends with the number of items that expired, when there are any", () => {
    const expired = (count: number): CollectReport => ({ ...report, tidied: { filteredDeleted: 3, expired: count, excerptsBlanked: 0 } });
    expect(renderReport(expired(1), "text").split("\n").at(-1)).toBe("1 item expired, left unsorted for more than 60 days");
    expect(renderReport(expired(12), "markdown").split("\n").slice(-2)).toEqual([
      "",
      "12 items expired, left unsorted for more than 60 days",
    ]);
  });

  it("ends with the number of excerpts blanked, when there are any, after the items that expired", () => {
    const tidied = (expired: number, excerptsBlanked: number): CollectReport => ({
      ...report,
      tidied: { filteredDeleted: 3, expired, excerptsBlanked },
    });
    expect(renderReport(tidied(0, 1), "text").split("\n").at(-1)).toBe("1 excerpt deleted, of an item discarded more than 90 days ago");
    expect(renderReport(tidied(2, 12), "text").split("\n").slice(-2)).toEqual([
      "2 items expired, left unsorted for more than 60 days",
      "12 excerpts deleted, of items discarded more than 90 days ago",
    ]);
    // Two paragraphs: Markdown would join two lines that follow each other.
    expect(renderReport(tidied(2, 12), "markdown").split("\n").slice(-4)).toEqual([
      "",
      "2 items expired, left unsorted for more than 60 days",
      "",
      "12 excerpts deleted, of items discarded more than 90 days ago",
    ]);
  });
});
