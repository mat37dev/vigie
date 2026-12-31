import { describe, expect, it } from "vitest";
import { evidenceKey, parseEvidence } from "@/decision/evidence";

describe("parseEvidence", () => {
  it.each([
    "/fr/items/128",
    "/en/items/128",
    "/fr/items/128/",
    "https://vigie.example.org/fr/items/128",
    "http://localhost:3160/en/items/128?utm_source=x#top",
    // The address of the same item in the members' area, with where to go back to.
    "https://vigie.example.org/fr/app/items/128?returnTo=%2Ffr%2Fapp%2Fretained",
  ])("reads the item of %s", (address) => {
    expect(parseEvidence(address)).toEqual({ kind: "item", id: 128 });
  });

  it.each(["/fr/packs/home-gardening/articles/clay-soil", "https://vigie.example.org/en/packs/home-gardening/articles/clay-soil"])(
    "reads the article of %s",
    (address) => {
      expect(parseEvidence(address)).toEqual({ kind: "article", packId: "home-gardening", slug: "clay-soil" });
    },
  );

  it.each([
    "128",
    "",
    "https://seeds.example.org/swap",
    "/fr/items/0",
    "/fr/items/12a",
    "/fr/items/99999999999",
    "/de/items/12",
    "/fr/items/12/edit",
    "/fr/app/articles/12",
    "/fr/packs/home-gardening/articles",
    "/fr/packs/Home/articles/clay",
    "/fr/packs/home-gardening/articles/Clay_Soil",
    "/fr/packs/home-gardening/digests/2027-W10-fr",
    "javascript:/fr/items/12",
    "https://[bad/fr/items/12",
  ])("refuses %s", (address) => {
    expect(parseEvidence(address)).toBeNull();
  });
});

describe("evidenceKey", () => {
  it("is the same for the French and English addresses of one page", () => {
    const keys = ["/fr/items/12", "https://vigie.example.org/en/items/12", "/fr/packs/a/articles/b"].map((address) => {
      const target = parseEvidence(address);
      return target && evidenceKey(target);
    });
    expect(keys[0]).toBe(keys[1]);
    expect(keys[2]).not.toBe(keys[0]);
  });
});
