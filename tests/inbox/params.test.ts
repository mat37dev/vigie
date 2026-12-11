import { describe, expect, it } from "vitest";
import {
  firstValue,
  inboxPath,
  parseItemId,
  parseLocale,
  parseMine,
  parsePage,
  parseUnread,
  pickPack,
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

  it("parseUnread is on only for 1", () => {
    expect(parseUnread("1")).toBe(true);
    for (const value of ["0", "true", "", undefined, 1]) {
      expect(parseUnread(value), String(value)).toBe(false);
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
    expect(inboxPath("en", { pack: "salesforce", page: 3, mine: true })).toBe(
      "/en/app/inbox?pack=salesforce&page=3&mine=1",
    );
    expect(inboxPath("fr", { pack: "design-web", unread: true })).toBe("/fr/app/inbox?pack=design-web&unread=1");
    expect(inboxPath("fr", { unread: false })).toBe("/fr/app/inbox");
    expect(inboxPath("fr", { pack: "salesforce", unread: true, relayed: true, q: "flow" })).toBe(
      "/fr/app/inbox?pack=salesforce&unread=1&relayed=1&q=flow",
    );
    expect(inboxPath("fr", { relayed: false })).toBe("/fr/app/inbox");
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

describe("pickPack", () => {
  const packs = [{ id: "alpha" }, { id: "beta" }, { id: "gamma" }];
  const owned = (...ids: string[]) => new Set(ids);

  it("opens the requested pack when it exists", () => {
    expect(pickPack(packs, "gamma", owned("beta"))).toBe(packs[2]);
  });

  it("without a request, opens the first pack the member owns a source in", () => {
    expect(pickPack(packs, undefined, owned("gamma", "beta"))).toBe(packs[1]);
  });

  it("an unknown request is treated as no request", () => {
    expect(pickPack(packs, "nope", owned("gamma"))).toBe(packs[2]);
  });

  it("falls back to the first pack when the member owns no source", () => {
    expect(pickPack(packs, undefined, owned())).toBe(packs[0]);
    expect(pickPack(packs, undefined, owned("elsewhere"))).toBe(packs[0]);
  });

  it("is undefined when there is no pack", () => {
    expect(pickPack([], undefined, owned("alpha"))).toBeUndefined();
  });
});
