import { describe, expect, it } from "vitest";
import {
  hasFilters,
  parseAuthor,
  parseAxis,
  parseLang,
  parsePeriod,
  parseRetainedFilters,
  parseReviewFilter,
  parseTag,
  periodStart,
  receivedQuery,
  retainedPath,
} from "@/retained/params";
import { safeReturnTo, sheetPath } from "@/sheets/paths";

const CHOICES = { axes: ["components", "security"], authors: ["alice", "d-seonay"] };

describe("filter parsing", () => {
  it("parseAxis keeps an axis of the pack only", () => {
    expect(parseAxis("security", CHOICES.axes)).toBe("security");
    for (const bad of ["Security", "other", "", " components", undefined, null, ["components"], 3]) {
      expect(parseAxis(bad, CHOICES.axes), String(bad)).toBeUndefined();
    }
  });

  it("parseTag keeps a tag written as a sheet stores it", () => {
    expect(parseTag("lwc")).toBe("lwc");
    expect(parseTag("spring-26")).toBe("spring-26");
    expect(parseTag("a".repeat(40))).toBe("a".repeat(40));
    for (const bad of ["LWC", "été", "a b", "-lwc", "lwc-", "a--b", "", "a".repeat(41), undefined, ["lwc"], 1]) {
      expect(parseTag(bad), String(bad)).toBeUndefined();
    }
  });

  it("parseLang keeps fr and en only", () => {
    expect(parseLang("fr")).toBe("fr");
    expect(parseLang("en")).toBe("en");
    for (const bad of ["FR", "de", "", undefined, null, ["fr"]]) {
      expect(parseLang(bad), String(bad)).toBeUndefined();
    }
  });

  it("parseAuthor keeps a member's handle, in lower case", () => {
    expect(parseAuthor("alice", CHOICES.authors)).toBe("alice");
    expect(parseAuthor("D-Seonay", CHOICES.authors)).toBe("d-seonay");
    for (const bad of ["bob", "", "alice ", undefined, null, ["alice"]]) {
      expect(parseAuthor(bad, CHOICES.authors), String(bad)).toBeUndefined();
    }
  });

  it("parsePeriod keeps 7d and 30d only", () => {
    expect(parsePeriod("7d")).toBe("7d");
    expect(parsePeriod("30d")).toBe("30d");
    for (const bad of ["7", "all", "90d", "", undefined, ["7d"]]) {
      expect(parsePeriod(bad), String(bad)).toBeUndefined();
    }
  });

  it("parseRetainedFilters reads every filter and leaves out the unknown ones", () => {
    expect(
      parseRetainedFilters(
        { pack: "salesforce", axis: "security", tag: "lwc", lang: "fr", author: "Alice", period: "30d", page: "2" },
        CHOICES,
      ),
    ).toEqual({ axis: "security", tag: "lwc", lang: "fr", author: "alice", period: "30d" });

    expect(
      parseRetainedFilters({ axis: "nope", tag: "Bad Tag", lang: "de", author: "mallory", period: "1y", other: "x" }, CHOICES),
    ).toEqual({});
    expect(parseRetainedFilters({ axis: "", tag: "", lang: "", author: "", period: "" }, CHOICES)).toEqual({});
  });

  it("parseReviewFilter keeps `todo` only", () => {
    expect(parseReviewFilter("todo")).toBe("todo");
    for (const bad of ["", "TODO", "done", undefined, ["todo"]]) {
      expect(parseReviewFilter(bad), String(bad)).toBeUndefined();
    }
    expect(parseRetainedFilters({ review: "todo" }, CHOICES)).toEqual({ review: "todo" });
    expect(parseRetainedFilters({ review: ["todo", "x"] }, CHOICES)).toEqual({ review: "todo" });
    expect(parseRetainedFilters({ review: "mine" }, CHOICES)).toEqual({});
  });

  it("parseRetainedFilters takes the first value of a repeated key", () => {
    expect(parseRetainedFilters({ tag: ["lwc", "apex"], lang: ["de", "fr"] }, CHOICES)).toEqual({ tag: "lwc" });
  });

  it("hasFilters is true as soon as one filter is set", () => {
    expect(hasFilters({})).toBe(false);
    for (const filters of [{ axis: "security" }, { tag: "lwc" }, { lang: "fr" as const }, { author: "alice" }, { period: "7d" as const }, { review: "todo" as const }]) {
      expect(hasFilters(filters), JSON.stringify(filters)).toBe(true);
    }
  });

  it("periodStart counts the days back from now", () => {
    const now = new Date("2026-12-08T12:00:00Z");

    expect(periodStart("7d", now)).toEqual(new Date("2026-12-01T12:00:00Z"));
    expect(periodStart("30d", now)).toEqual(new Date("2026-11-08T12:00:00Z"));
    expect(periodStart(undefined, now)).toBeUndefined();
  });
});

describe("retainedPath", () => {
  it("is the plain page for the default view", () => {
    expect(retainedPath("fr")).toBe("/fr/app/retained");
    expect(retainedPath("en", { page: 1 })).toBe("/en/app/retained");
  });

  it("carries only the values that differ from the default, in a fixed order", () => {
    expect(retainedPath("fr", { pack: "salesforce", page: 3 })).toBe("/fr/app/retained?pack=salesforce&page=3");
    expect(
      retainedPath("en", {
        page: 2,
        period: "7d",
        author: "d-seonay",
        lang: "fr",
        tag: "lwc",
        axis: "security",
        pack: "design-web",
      }),
    ).toBe("/en/app/retained?pack=design-web&axis=security&tag=lwc&lang=fr&author=d-seonay&period=7d&page=2");
    expect(retainedPath("fr", { review: "todo", page: 2, pack: "salesforce" })).toBe(
      "/fr/app/retained?pack=salesforce&review=todo&page=2",
    );
  });

  it("round-trips through the parser", () => {
    const path = retainedPath("fr", { pack: "salesforce", axis: "components", tag: "spring-26", author: "alice", period: "30d" });
    const query = Object.fromEntries(new URL(path, "https://vigie.example").searchParams);

    expect(parseRetainedFilters(query, CHOICES)).toEqual({ axis: "components", tag: "spring-26", author: "alice", period: "30d" });
  });
});

describe("receivedQuery", () => {
  it("writes a received query like retainedPath does, so a canonical address compares equal", () => {
    const path = retainedPath("fr", { pack: "salesforce", tag: "lwc", page: 2 });

    expect(`/fr/app/retained${receivedQuery({ pack: "salesforce", tag: "lwc", page: "2" })}`).toBe(path);
    expect(receivedQuery({})).toBe("");
  });

  it("keeps empty and repeated values, so such an address differs from the canonical one", () => {
    expect(receivedQuery({ pack: "salesforce", axis: "", tag: undefined })).toBe("?pack=salesforce&axis=");
    expect(receivedQuery({ tag: ["lwc", "apex"] })).toBe("?tag=lwc&tag=apex");
  });
});

describe("returnTo of the Retained page", () => {
  it("safeReturnTo accepts a Retained view and sheetPath carries it", () => {
    const back = retainedPath("fr", {
      pack: "salesforce",
      axis: "security",
      tag: "lwc",
      lang: "en",
      author: "d-seonay",
      period: "7d",
      page: 2,
    });

    expect(safeReturnTo(back, "fr")).toBe(back);
    expect(safeReturnTo("/en/app/retained", "en")).toBe("/en/app/retained");
    const url = new URL(sheetPath("fr", 9, back), "https://vigie.example");
    expect(safeReturnTo(url.searchParams.get("returnTo"), "fr")).toBe(back);
  });

  it("still refuses a Retained address that is unsafe or of another locale", () => {
    for (const bad of [
      "/en/app/retained",
      "/fr/retained",
      "//evil.example/fr/app/retained",
      "/fr/app/retained?tag=javascript:alert(1)",
      "/fr/app/retained/../../login",
      "/fr/app/retained?pack=a b",
    ]) {
      expect(safeReturnTo(bad, "fr"), bad).toBe("/fr/app/inbox");
    }
  });
});
