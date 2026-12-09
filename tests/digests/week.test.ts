import { describe, expect, it } from "vitest";
import { addDays, currentWeek, formatWeek, mondayOf, parseWeek, startOfDay, weekBounds } from "@/digests/week";

const HOUR = 60 * 60 * 1000;

describe("currentWeek", () => {
  it("keeps Sunday 23:30 in Paris in the week that ends, though it is Sunday 22:30 in UTC", () => {
    expect(currentWeek(new Date("2026-12-13T22:30:00Z"))).toBe("2026-12-07");
  });

  it("starts the next week at Sunday 23:30 in UTC, already Monday 00:30 in Paris", () => {
    expect(currentWeek(new Date("2026-12-13T23:30:00Z"))).toBe("2026-12-14");
  });

  it("uses summer time in summer: Sunday 23:30 in Paris is 21:30 in UTC", () => {
    expect(currentWeek(new Date("2026-07-05T21:30:00Z"))).toBe("2026-06-29");
    expect(currentWeek(new Date("2026-07-05T22:00:00Z"))).toBe("2026-07-06");
  });

  it("names a week by its Monday across a new year", () => {
    expect(currentWeek(new Date("2027-01-01T12:00:00Z"))).toBe("2026-12-28");
  });
});

describe("weekBounds", () => {
  it("runs from Monday midnight in Paris to the next Monday midnight, in winter", () => {
    expect(weekBounds("2026-12-07")).toEqual({
      start: new Date("2026-12-06T23:00:00Z"),
      end: new Date("2026-12-13T23:00:00Z"),
    });
  });

  it("is an hour shorter in the week the clocks go forward (last Sunday of March)", () => {
    const { start, end } = weekBounds("2027-03-22");

    expect(start).toEqual(new Date("2027-03-21T23:00:00Z"));
    expect(end).toEqual(new Date("2027-03-28T22:00:00Z"));
    expect(end.getTime() - start.getTime()).toBe(7 * 24 * HOUR - HOUR);
  });

  it("is an hour longer in the week the clocks go back (last Sunday of October)", () => {
    const { start, end } = weekBounds("2026-10-19");

    expect(start).toEqual(new Date("2026-10-18T22:00:00Z"));
    expect(end).toEqual(new Date("2026-10-25T23:00:00Z"));
    expect(end.getTime() - start.getTime()).toBe(7 * 24 * HOUR + HOUR);
  });

  it("follows on from the previous week without a gap", () => {
    expect(weekBounds("2027-03-29").start).toEqual(weekBounds("2027-03-22").end);
  });
});

describe("startOfDay", () => {
  it("gives midnight in Paris on the days the clocks change", () => {
    expect(startOfDay("2027-03-28")).toEqual(new Date("2027-03-27T23:00:00Z"));
    expect(startOfDay("2026-10-25")).toEqual(new Date("2026-10-24T22:00:00Z"));
  });
});

describe("mondayOf and addDays", () => {
  it("finds the Monday of any day of the week, Sunday included", () => {
    expect(mondayOf("2026-12-07")).toBe("2026-12-07");
    expect(mondayOf("2026-12-09")).toBe("2026-12-07");
    expect(mondayOf("2026-12-13")).toBe("2026-12-07");
    expect(mondayOf("2027-01-03")).toBe("2026-12-28");
  });

  it("counts days across months and leap years", () => {
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2026-12-28", 7)).toBe("2027-01-04");
    expect(addDays("2026-03-02", -1)).toBe("2026-03-01");
  });
});

describe("parseWeek", () => {
  it("accepts a Monday", () => {
    expect(parseWeek("2026-12-07")).toBe("2026-12-07");
  });

  it("refuses another day, a day that does not exist and anything else", () => {
    expect(parseWeek("2026-12-08")).toBeNull();
    expect(parseWeek("2026-02-30")).toBeNull();
    expect(parseWeek("2026-12-7")).toBeNull();
    expect(parseWeek("monday")).toBeNull();
    expect(parseWeek(undefined)).toBeNull();
  });
});

describe("formatWeek", () => {
  it("gives the Monday in words, in each locale", () => {
    expect(formatWeek("2026-12-07", "fr")).toBe("7 décembre 2026");
    expect(formatWeek("2026-12-07", "en")).toBe("December 7, 2026");
  });
});
