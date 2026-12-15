import { describe, expect, it } from "vitest";
import { firstName, keptLabel } from "@/public/members";

describe("firstName", () => {
  it("keeps the first word of an account name", () => {
    expect(firstName("Mathieu Crosnier")).toBe("Mathieu");
    expect(firstName("  Mathéo  Delaunay ")).toBe("Mathéo");
    expect(firstName("Alice")).toBe("Alice");
  });

  it("gives nothing for an empty name", () => {
    expect(firstName("")).toBeNull();
    expect(firstName("   ")).toBeNull();
  });
});

describe("keptLabel", () => {
  const t = (key: "kept" | "keptBy", values: { date: string; name?: string }) =>
    key === "kept" ? `Kept on ${values.date}` : `Kept on ${values.date} by ${values.name}`;
  const format = (date: Date) => date.toISOString().slice(0, 10);
  const day = new Date("2026-12-11T10:00:00Z");

  it("names the member when known", () => {
    expect(keptLabel(t, { decidedAt: day, keptBy: "Mathieu" }, format)).toBe("Kept on 2026-12-11 by Mathieu");
  });

  it("gives the date alone once the account is gone, and nothing without a date", () => {
    expect(keptLabel(t, { decidedAt: day, keptBy: null }, format)).toBe("Kept on 2026-12-11");
    expect(keptLabel(t, { decidedAt: null, keptBy: "Mathieu" }, format)).toBeUndefined();
  });
});
