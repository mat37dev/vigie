import { describe, expect, it } from "vitest";
import {
  hasPublicFilters,
  parsePackId,
  parsePublicFilters,
  publicItemPath,
  publicPackPath,
  publicPackQuery,
} from "@/public/params";

const AXES = ["components", "security"];

describe("parsePackId", () => {
  it("keeps a slug and refuses anything else", () => {
    expect(parsePackId("design-web")).toBe("design-web");
    expect(parsePackId("salesforce")).toBe("salesforce");
    for (const bad of ["", "Design", "a/b", "../x", "a--b", "-a", "a ", "a".repeat(101), undefined, 3, ["salesforce"]]) {
      expect(parsePackId(bad), String(bad)).toBeNull();
    }
  });
});

describe("parsePublicFilters", () => {
  it("keeps the known axis, tag, language and period", () => {
    expect(parsePublicFilters({ axis: "security", tag: "lwc", lang: "fr", period: "7d" }, AXES)).toEqual({
      axis: "security",
      tag: "lwc",
      lang: "fr",
      period: "7d",
    });
  });

  it("leaves out unknown, empty, malformed and repeated values", () => {
    expect(parsePublicFilters({ axis: "other", tag: "Not A Tag", lang: "de", period: "1y" }, AXES)).toEqual({});
    expect(parsePublicFilters({ axis: "", tag: "" }, AXES)).toEqual({});
    expect(parsePublicFilters({ tag: ["lwc", "apex"] }, AXES)).toEqual({ tag: "lwc" });
  });

  it("never carries the private author and review filters", () => {
    const filters = parsePublicFilters({ author: "alice", review: "todo", tag: "lwc" }, AXES);

    expect(filters).toEqual({ tag: "lwc" });
    expect(publicPackQuery({ ...filters, author: "alice", review: "todo" } as never)).toBe("tag=lwc");
  });
});

describe("hasPublicFilters", () => {
  it("says whether any filter is set", () => {
    expect(hasPublicFilters({})).toBe(false);
    expect(hasPublicFilters({ period: "30d" })).toBe(true);
  });
});

describe("publicPackPath", () => {
  it("writes only what differs from the default, always in the same order", () => {
    expect(publicPackPath("fr", "salesforce")).toBe("/fr/packs/salesforce");
    expect(publicPackPath("en", "salesforce", { page: 1 })).toBe("/en/packs/salesforce");
    expect(publicPackPath("en", "salesforce", { page: 3, period: "30d", lang: "en", tag: "lwc", axis: "security" })).toBe(
      "/en/packs/salesforce?axis=security&tag=lwc&lang=en&period=30d&page=3",
    );
  });
});

describe("publicItemPath", () => {
  it("is the item id under the locale", () => {
    expect(publicItemPath("fr", 42)).toBe("/fr/items/42");
  });
});
