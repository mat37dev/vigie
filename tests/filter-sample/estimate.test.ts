import { describe, expect, it } from "vitest";
import { estimateMissShare, exactInterval, formatShare, MIN_REVIEWED_WEEKS } from "@/filter-sample/estimate";

describe("exactInterval", () => {
  // J. A. Hanley, McGill University, course 607, "95% Confidence Intervals for a proportion" (Clopper-Pearson):
  // https://jhanley.biostat.mcgill.ca/c607/ch08/95CIforP.pdf
  it.each([
    [0, 1, 0, 0.975],
    [0, 20, 0, 0.168],
    [0, 80, 0, 0.045],
    [0, 100, 0, 0.036],
    [1, 20, 0.001, 0.249],
    [1, 80, 0, 0.068],
    [3, 80, 0.008, 0.106],
    [4, 80, 0.014, 0.123],
    [9, 20, 0.231, 0.685],
    [10, 100, 0.049, 0.176],
    [20, 80, 0.16, 0.359],
    [20, 40, 0.338, 0.662],
  ])("gives the published limits for %i of %i", (count, total, low, high) => {
    const interval = exactInterval(count, total);
    expect(interval.low.toFixed(3)).toBe(low.toFixed(3));
    expect(interval.high.toFixed(3)).toBe(high.toFixed(3));
  });

  it("leaves no share out for sure when none was found, or when all were", () => {
    // Known in closed form: (1 - high)^n = 2.5%.
    expect(exactInterval(0, 80).low).toBe(0);
    expect(exactInterval(0, 80).high).toBeCloseTo(1 - 0.025 ** (1 / 80), 10);
    expect(exactInterval(80, 80).high).toBe(1);
    expect(exactInterval(80, 80).low).toBeCloseTo(0.025 ** (1 / 80), 10);
  });

  it("holds the share, and narrows as the items add up, over years of samples", () => {
    let width = 1;
    for (const total of [20, 80, 1000, 10_000]) {
      const { low, high } = exactInterval(total / 20, total);
      expect(low).toBeLessThan(0.05);
      expect(high).toBeGreaterThan(0.05);
      expect(high - low).toBeLessThan(width);
      width = high - low;
    }
  });
});

describe("estimateMissShare", () => {
  it("says nothing before four reviewed weeks, however many items were reviewed", () => {
    expect(MIN_REVIEWED_WEEKS).toBe(4);
    expect(estimateMissShare({ weeks: 0, reviewed: 0, rescued: 0 })).toBeNull();
    expect(estimateMissShare({ weeks: 3, reviewed: 60, rescued: 5 })).toBeNull();
  });

  it("is the rescued items out of the reviewed ones, with its margin", () => {
    expect(estimateMissShare({ weeks: 4, reviewed: 80, rescued: 4 })).toEqual({ share: 0.05, ...exactInterval(4, 80) });
    expect(estimateMissShare({ weeks: 4, reviewed: 80, rescued: 0 })).toEqual({ share: 0, ...exactInterval(0, 80) });
  });
});

describe("formatShare", () => {
  it("keeps two digits, which small shares need", () => {
    expect(formatShare(0.0451, "en")).toBe("4.5%");
    expect(formatShare(0.0451, "fr")).toMatch(/^4,5\s%$/);
    expect(formatShare(0, "en")).toBe("0%");
  });

  it("does not round to nothing a share that is not", () => {
    // The lower end for 1 of 80.
    expect(formatShare(exactInterval(1, 80).low, "en")).toBe("0.032%");
    expect(formatShare(0.359, "en")).toBe("36%");
    expect(formatShare(1, "en")).toBe("100%");
  });
});
