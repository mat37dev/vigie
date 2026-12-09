import { describe, expect, it } from "vitest";
import { DEFAULT_COLLECT_TIMES, nextRunAt, parseTimes } from "@/collect/schedule";

const at = (iso: string) => new Date(iso);

describe("parseTimes", () => {
  it("reads HH:MM times as minutes after midnight, sorted and without duplicates", () => {
    expect(parseTimes(DEFAULT_COLLECT_TIMES)).toEqual([317, 677, 1037]);
    expect(parseTimes(" 23:59, 00:00 ,12:30,00:00,")).toEqual([0, 750, 1439]);
  });

  it.each(["", " , ", "5:17", "24:00", "12:60", "noon", "05:17,7"])("refuses %j", (value) => {
    expect(() => parseTimes(value)).toThrow(/COLLECT_TIMES/);
  });
});

describe("nextRunAt", () => {
  const times = parseTimes(DEFAULT_COLLECT_TIMES);

  it("picks the next time of the same day", () => {
    expect(nextRunAt(at("2026-12-09T00:00:00Z"), times)).toEqual(at("2026-12-09T05:17:00Z"));
    expect(nextRunAt(at("2026-12-09T05:17:30Z"), times)).toEqual(at("2026-12-09T11:17:00Z"));
    expect(nextRunAt(at("2026-12-09T17:16:59.999Z"), times)).toEqual(at("2026-12-09T17:17:00Z"));
  });

  it("never returns the current instant, so a run that ends at once is not repeated", () => {
    expect(nextRunAt(at("2026-12-09T11:17:00Z"), times)).toEqual(at("2026-12-09T17:17:00Z"));
  });

  it("goes to the first time of the next day, across months and years", () => {
    expect(nextRunAt(at("2026-12-09T17:17:00Z"), times)).toEqual(at("2026-12-10T05:17:00Z"));
    expect(nextRunAt(at("2026-12-31T23:00:00Z"), times)).toEqual(at("2027-01-01T05:17:00Z"));
    expect(nextRunAt(at("2026-02-28T20:00:00Z"), [0])).toEqual(at("2026-03-01T00:00:00Z"));
  });
});
