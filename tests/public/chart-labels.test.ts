import { describe, expect, it } from "vitest";
import { hasDayLabel, shortDay } from "@/public/chart-labels";

describe("shortDay", () => {
  it("writes a day short, in the language of the page", () => {
    expect(shortDay("2026-12-09", "fr")).toBe("9 déc.");
    expect(shortDay("2026-12-09", "en")).toBe("Dec 9");
  });

  it("keeps the day whatever the time zone of the server", () => {
    expect(shortDay("2027-01-01", "en")).toBe("Jan 1");
  });
});

describe("hasDayLabel", () => {
  const labelled = (count: number) => Array.from({ length: count }, (_, index) => index).filter((index) => hasDayLabel(index, count));

  it("writes every date of a week, then one in five and the last", () => {
    expect(labelled(7)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(labelled(30)).toEqual([0, 5, 10, 15, 20, 25, 29]);
    expect(labelled(90).slice(-3)).toEqual([80, 85, 89]);
  });

  it("never writes two dates side by side beyond ten bars, however many days a young pack has", () => {
    for (let count = 11; count <= 90; count += 1) {
      const days = labelled(count);
      expect(Math.min(...days.slice(1).map((day, index) => day - days[index])), String(count)).toBeGreaterThan(1);
    }
    expect(labelled(27).at(-1)).toBe(25);
  });
});
