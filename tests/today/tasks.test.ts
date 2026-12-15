import { describe, expect, it } from "vitest";
import { todayPath } from "@/today/paths";
import { DIGEST_DUE_FROM_WEEKDAY, nextReadjustment, SORT_LATE_AFTER_DAYS, weekdayOf } from "@/today/tasks";

describe("nextReadjustment", () => {
  it("falls a calendar month after the last readjustment", () => {
    expect(nextReadjustment("2026-12-15", "2027-01-10")).toEqual({ due: "2027-01-15", overdue: false });
  });

  it("is overdue from the day it falls", () => {
    expect(nextReadjustment("2026-12-15", "2027-01-15")).toEqual({ due: "2027-01-15", overdue: true });
    expect(nextReadjustment("2026-12-15", "2027-02-01")).toEqual({ due: "2027-01-15", overdue: true });
  });

  it("stops at the last day of a shorter month", () => {
    expect(nextReadjustment("2027-01-31", "2027-02-01")).toEqual({ due: "2027-02-28", overdue: false });
    expect(nextReadjustment("2028-01-31", "2028-02-01").due).toBe("2028-02-29");
    expect(nextReadjustment("2026-12-31", "2027-01-01").due).toBe("2027-01-31");
  });

  it("has no date without a last readjustment", () => {
    expect(nextReadjustment(undefined, "2027-01-10")).toEqual({ due: null, overdue: false });
  });
});

describe("the thresholds", () => {
  it("are four days for a late item and Thursday for the digest", () => {
    expect(SORT_LATE_AFTER_DAYS).toBe(4);
    expect(DIGEST_DUE_FROM_WEEKDAY).toBe(4);
  });
});

describe("weekdayOf", () => {
  it("counts from Monday, 1, to Sunday, 7", () => {
    expect(weekdayOf("2026-12-14")).toBe(1);
    expect(weekdayOf("2026-12-17")).toBe(4);
    expect(weekdayOf("2026-12-20")).toBe(7);
  });
});

describe("todayPath", () => {
  it("leads to the first page of the members' area", () => {
    expect(todayPath("fr")).toBe("/fr/app/today");
  });
});
