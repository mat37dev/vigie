import { describe, expect, it } from "vitest";
import { addPath, afterAddPath, parseAddedNotice } from "@/manual/paths";

describe("addPath", () => {
  it("carries the pack and a safe way back", () => {
    expect(addPath("fr", "sf", "/fr/app/inbox?pack=sf&mine=1")).toBe(
      "/fr/app/add?pack=sf&returnTo=%2Ffr%2Fapp%2Finbox%3Fpack%3Dsf%26mine%3D1",
    );
    expect(addPath("fr", "sf", "https://evil.example.com/")).toBe("/fr/app/add?pack=sf&returnTo=%2Ffr%2Fapp%2Finbox");
  });
});

describe("afterAddPath", () => {
  it("opens the inbox on the pack of the item, first page, every source, keeping the unread toggle", () => {
    expect(afterAddPath("/en/app/inbox?pack=sf&page=3&mine=1&unread=1", "en", "web", "added")).toBe(
      "/en/app/inbox?pack=web&unread=1&added=added",
    );
    expect(afterAddPath("/en/app/inbox", "en", "sf", "promoted")).toBe("/en/app/inbox?pack=sf&added=promoted");
  });

  it("falls back to the inbox for an unsafe address", () => {
    expect(afterAddPath("//evil.example.com", "en", "sf", "added")).toBe("/en/app/inbox?pack=sf&added=added");
    expect(afterAddPath(undefined, "fr", "sf", "added")).toBe("/fr/app/inbox?pack=sf&added=added");
  });

  it("keeps another page of the private area as it is", () => {
    expect(afterAddPath("/fr/app/retained?pack=sf", "fr", "sf", "added")).toBe("/fr/app/retained?pack=sf&added=added");
    expect(afterAddPath("/fr/app/sources", "fr", "sf", "added")).toBe("/fr/app/sources?added=added");
  });
});

describe("parseAddedNotice", () => {
  it("knows two values", () => {
    expect(parseAddedNotice("added")).toBe("added");
    expect(parseAddedNotice("promoted")).toBe("promoted");
    expect(parseAddedNotice("revived")).toBe("revived");
    expect(parseAddedNotice("1")).toBeNull();
    expect(parseAddedNotice(undefined)).toBeNull();
  });
});
