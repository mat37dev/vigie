import { describe, expect, it } from "vitest";
import { shortDay } from "@/public/chart-labels";

describe("shortDay", () => {
  it("writes a day short, in the language of the page", () => {
    expect(shortDay("2026-12-09", "fr")).toBe("9 déc.");
    expect(shortDay("2026-12-09", "en")).toBe("Dec 9");
  });

  it("keeps the day whatever the time zone of the server", () => {
    expect(shortDay("2027-01-01", "en")).toBe("Jan 1");
  });
});
