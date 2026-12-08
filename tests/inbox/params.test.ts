import { describe, expect, it } from "vitest";
import {
  firstValue,
  inboxPath,
  parseItemId,
  parseLocale,
  parseMine,
  parsePage,
  safeHttpUrl,
} from "@/inbox/params";

describe("query-string parsing", () => {
  it("parsePage accepts plain positive integers and falls back to 1", () => {
    expect(parsePage("1")).toBe(1);
    expect(parsePage("7")).toBe(7);
    for (const bad of ["0", "-2", "2.5", "1e2", "abc", "", " 3", "03", undefined, null, 4]) {
      expect(parsePage(bad), String(bad)).toBe(1);
    }
    expect(parsePage("999999999")).toBe(1_000_000);
  });

  it("parseItemId rejects values outside the id column", () => {
    expect(parseItemId("2147483647")).toBe(2147483647);
    expect(parseItemId("2147483648")).toBeNull();
    expect(parseItemId("12345678901")).toBeNull();
  });

  it("parseMine is on only for 1", () => {
    expect(parseMine("1")).toBe(true);
    for (const other of ["0", "true", "", undefined, null]) {
      expect(parseMine(other)).toBe(false);
    }
  });

  it("parseLocale falls back to the default locale", () => {
    expect(parseLocale("en")).toBe("en");
    expect(parseLocale("fr")).toBe("fr");
    expect(parseLocale("//evil.example")).toBe("fr");
    expect(parseLocale(undefined)).toBe("fr");
  });

  it("firstValue takes the first of a repeated key", () => {
    expect(firstValue(["a", "b"])).toBe("a");
    expect(firstValue("a")).toBe("a");
    expect(firstValue(undefined)).toBeUndefined();
  });
});

describe("inboxPath", () => {
  it("only carries what differs from the default view", () => {
    expect(inboxPath("fr")).toBe("/fr/app/inbox");
    expect(inboxPath("en", { pack: "salesforce", page: 1, mine: false })).toBe("/en/app/inbox?pack=salesforce");
    expect(inboxPath("en", { pack: "salesforce", page: 3, mine: true, undo: 12 })).toBe(
      "/en/app/inbox?pack=salesforce&page=3&mine=1&undo=12",
    );
  });
});

describe("safeHttpUrl", () => {
  it("accepts only http and https", () => {
    expect(safeHttpUrl("https://example.com/a?b=c")).toBe("https://example.com/a?b=c");
    expect(safeHttpUrl("http://example.com")).toBe("http://example.com");
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "ftp://example.com", "//example.com", "x", ""]) {
      expect(safeHttpUrl(bad), bad).toBeNull();
    }
  });
});
