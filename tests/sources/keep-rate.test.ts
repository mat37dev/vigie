import { describe, expect, it } from "vitest";
import { noReasons } from "@/sources/decisions";
import { keepRateChart } from "@/sources/keep-rate";
import { isLowYield, type ReadjustmentRow, sortReadjustment } from "@/sources/readjustment";

function row(id: string, retained: number, discarded: number, overrides: Partial<ReadjustmentRow> = {}): ReadjustmentRow {
  const sorted = retained + discarded;
  const counts = { collected: 50, rate: sorted === 0 ? null : retained / sorted, ...overrides };
  return {
    id,
    name: id,
    manual: false,
    lang: "en",
    category: "press",
    method: "pull",
    owner: "octocat",
    removedAt: null,
    filtered: 0,
    missed: 0,
    shared: 0,
    discarded,
    reasons: noReasons(),
    retained,
    expired: 0,
    sheets: 0,
    score: null,
    highImpact: 0,
    highImpactRate: null,
    lowYield: isLowYield(counts),
    ...counts,
  };
}

describe("keepRateChart", () => {
  it("gives each source its rate with the number of items it is worked out from", () => {
    const { bars } = keepRateChart([row("three", 1, 2), row("fifty", 20, 30)]);

    expect(bars.map(({ row: { id }, rate, sorted }) => ({ id, rate, sorted }))).toEqual([
      { id: "three", rate: 1 / 3, sorted: 3 },
      { id: "fifty", rate: 0.4, sorted: 50 },
    ]);
  });

  it("keeps a source without any decision apart, while a source that only had discards is at 0", () => {
    const { bars, undecided } = keepRateChart([row("discards", 0, 4), row("silent", 0, 0), row("expired", 0, 0, { expired: 9 })]);

    expect(bars.map((bar) => [bar.row.id, bar.rate])).toEqual([["discards", 0]]);
    expect(undecided.map(({ id }) => id)).toEqual(["silent", "expired"]);
  });

  it("follows the order of the table", () => {
    const rows = [row("b", 5, 5), row("a", 1, 19), row("c", 9, 1), row("none", 0, 0)];

    expect(keepRateChart(sortReadjustment(rows, "rate", "asc")).bars.map((bar) => bar.row.id)).toEqual(["a", "b", "c"]);
    expect(keepRateChart(sortReadjustment(rows, "source", "desc")).bars.map((bar) => bar.row.id)).toEqual(["c", "b", "a"]);
  });

  it("has no bar for a pack without sources or decisions", () => {
    expect(keepRateChart([])).toEqual({ bars: [], undecided: [] });
    expect(keepRateChart([row("silent", 0, 0)]).bars).toEqual([]);
  });
});
