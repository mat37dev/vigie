import { describe, expect, it } from "vitest";
import { safeReturnTo, sheetPath } from "@/sheets/paths";

describe("safeReturnTo", () => {
  it("keeps a path of the private area of the same locale", () => {
    for (const path of [
      "/fr/app/inbox",
      "/fr/app/inbox?pack=salesforce",
      "/fr/app/inbox?pack=design-web&page=3&mine=1&unread=1",
      "/fr/app/sources",
      "/fr/app/inbox?pack=a%3Ab",
      "/fr/app/retained",
      "/fr/app/retained?pack=salesforce&axis=security&tag=lwc&lang=en&author=d-seonay&period=7d&page=2",
    ]) {
      expect(safeReturnTo(path, "fr"), path).toBe(path);
    }
    expect(safeReturnTo("/en/app/inbox?pack=salesforce", "en")).toBe("/en/app/inbox?pack=salesforce");
  });

  it("falls back to the inbox of the locale for anything else", () => {
    const bad: unknown[] = [
      undefined,
      null,
      42,
      ["/fr/app/inbox"],
      { toString: () => "/fr/app/inbox" },
      "",
      "/",
      "/fr",
      "/fr/app",
      "/fr/apps/inbox",
      "/fr/login",
      "/fr/application",
      "fr/app/inbox",
      "/en/app/inbox",
      "https://evil.example/fr/app/inbox",
      "http:/fr/app/inbox",
      "//evil.example/fr/app/",
      "///evil.example/fr/app/",
      "/fr/app//evil.example",
      "/fr/app/inbox?next=//evil.example",
      "/\\evil.example/fr/app/",
      "/fr/app/\\\\evil.example",
      "/fr/app/inbox\\..\\..\\login",
      "javascript:alert(1)//fr/app/",
      "/fr/app/inbox?x=javascript:alert(1)",
      "data:text/html,/fr/app/",
      "/fr/app/../login",
      "/fr/app/./../../login",
      "/fr/app/..",
      "/fr/app/retained/../../login",
      "/fr/app/retained?tag=javascript:alert(1)",
      "/fr/app/%2e%2e/login",
      "/fr/app/%2E%2E/%2e%2E/login",
      "/fr/app/.%2e/login",
      "/fr/app/inbox\n",
      "/fr/app/inbox\r\nSet-Cookie: x=1",
      "/fr/app/in box",
      "/fr/app/\tinbox",
      "/fr/app/inbox\u0000",
      " /fr/app/inbox",
      `/fr/app/inbox?pack=${"a".repeat(1100)}`,
    ];
    for (const value of bad) {
      expect(safeReturnTo(value, "fr"), JSON.stringify(String(value))).toBe("/fr/app/inbox");
    }
  });

  it("allows a dotted name that is not a dot segment", () => {
    expect(safeReturnTo("/fr/app/inbox?pack=a.b", "fr")).toBe("/fr/app/inbox?pack=a.b");
  });
});

describe("sheetPath", () => {
  it("links the sheet page and carries the inbox view", () => {
    expect(sheetPath("fr", 12, "/fr/app/inbox?pack=salesforce&page=2")).toBe(
      "/fr/app/items/12?returnTo=%2Ffr%2Fapp%2Finbox%3Fpack%3Dsalesforce%26page%3D2",
    );
  });

  it("leaves out a return to the plain inbox, and an unsafe one", () => {
    expect(sheetPath("en", 3, "/en/app/inbox")).toBe("/en/app/items/3");
    expect(sheetPath("en", 3)).toBe("/en/app/items/3");
    expect(sheetPath("en", 3, "https://evil.example")).toBe("/en/app/items/3");
  });

  it("round-trips through the query string", () => {
    const back = "/fr/app/inbox?pack=design-web&mine=1&unread=1";
    const url = new URL(sheetPath("fr", 7, back), "https://vigie.example");

    expect(safeReturnTo(url.searchParams.get("returnTo"), "fr")).toBe(back);
  });
});
