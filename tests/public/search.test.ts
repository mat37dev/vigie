import { PgDialect } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { itemSheets, type NewItem, type NewItemSheet } from "@/db/schema";
import { SEARCH_MAX_LENGTH } from "@/inbox/search";
import { hasPublicFilters, parsePublicFilters, publicPackQuery, publicSelectionPath } from "@/public/params";
import { listPublicItems, matchesPublicSearch } from "@/public/queries";
import { parsePublicSearch, publicSearchWords } from "@/public/search";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack, addUser } from "../helpers/inbox";

const PACK = "salesforce";

describe("parsePublicSearch", () => {
  it("trims, collapses spaces and cuts to the maximum", () => {
    expect(parsePublicSearch("  Agent   Force \n")).toBe("Agent Force");
    expect(parsePublicSearch("x".repeat(5000))).toHaveLength(SEARCH_MAX_LENGTH);
  });

  it("is no search when there is no word to find", () => {
    for (const value of [undefined, "", "   ", "-", " – -- ", "\u0000", "\u0301", ["a"]]) {
      expect(parsePublicSearch(value), JSON.stringify(value)).toBeUndefined();
    }
  });

  it("drops what a database refuses: control characters and halves of a character", () => {
    expect(parsePublicSearch("agent\u0000force\u0007")).toBe("agent force");
    // The cut falls in the middle of the emoji.
    const cut = parsePublicSearch(`${"x".repeat(SEARCH_MAX_LENGTH - 1)}\u{1F600}`);
    expect(cut).toBe("x".repeat(SEARCH_MAX_LENGTH - 1));
  });
});

describe("publicSearchWords", () => {
  it("folds the words, each once, with a space for a hyphen", () => {
    expect(publicSearchWords("Été ÉTÉ l’API")).toEqual(["ete", "l'api"]);
    expect(publicSearchWords("record-triggered e‑mail - -flow-")).toEqual(["record triggered", "e mail", "flow"]);
  });
});

describe("the search in the address of the selection", () => {
  it("is read with the other filters, and written after them, before the page", () => {
    const filters = parsePublicFilters({ q: "  été  50% ", axis: "security", tag: "lwc", lang: "fr", period: "90d" }, ["security"]);

    expect(filters).toEqual({ axis: "security", tag: "lwc", lang: "fr", period: "90d", q: "été 50%" });
    expect(publicSelectionPath("fr", PACK, { ...filters, page: 2 })).toBe(
      "/fr/packs/salesforce/selection?axis=security&tag=lwc&lang=fr&period=90d&q=%C3%A9t%C3%A9+50%25&page=2",
    );
  });

  it("comes back the same from the address it is written in", () => {
    for (const q of ["a&b=c#d", "100% <b>", "l'été \"x\" + y", "c:\\x_y"]) {
      const query = Object.fromEntries(new URLSearchParams(publicPackQuery({ q })));
      expect(parsePublicFilters(query, [])).toEqual({ q });
    }
  });

  it("counts as a filter, and takes the first value of a repeated one", () => {
    expect(hasPublicFilters({ q: "flow" })).toBe(true);
    expect(parsePublicFilters({ q: ["flow", "apex"] }, [])).toEqual({ q: "flow" });
    expect(parsePublicFilters({ q: " " }, [])).toEqual({});
  });
});

describe("listPublicItems with a search", () => {
  let db: Db;

  async function addKept(title: string, options: { sourceKey?: string; item?: Partial<NewItem>; sheet?: Partial<NewItemSheet> } = {}) {
    const itemId = await addItem(db, PACK, {
      sourceKey: options.sourceKey ?? "blog",
      title,
      excerpt: "Zanzibar",
      state: "retained",
      decidedBy: "alice",
      decidedAt: new Date(),
      ...options.item,
    });
    await db.insert(itemSheets).values({
      itemId,
      summary: "Nothing special.",
      summaryLang: "en",
      authorIdentity: true,
      intention: true,
      freshness: true,
      evidence: true,
      crossChecked: true,
      relevance: true,
      impact: "low",
      impactNote: "Quagga",
      axis: "components",
      tags: [],
      authorId: "alice",
      ...options.sheet,
    });
    return itemId;
  }

  const search = (q: string, filters: { axis?: string; tag?: string; page?: number } = {}) =>
    listPublicItems(db, { packId: PACK, page: 1, ...filters, search: q });
  const titles = async (q: string, filters: { axis?: string; tag?: string } = {}) =>
    (await search(q, filters)).items.map((item) => item.title).sort();

  beforeAll(async () => {
    db = await createTestDb();
    await addUser(db, "alice");
    await addPack(db, PACK, [
      { key: "blog", name: "Développeurs Blog" },
      { key: "manual", type: "manual", name: "Handmade" },
    ]);
    await addKept("Élan des équipes", { sheet: { summary: "Les déploiements deviennent\nplus rapides.", tags: ["release-notes"] } });
    await addKept("Record-triggered flows", { sheet: { axis: "security", tags: ["flow", "apex"] } });
    await addKept("Prices up by 50%", { item: { matchedTerms: ["okapi"], axes: ["narwhal"] } });
    await addKept("Prices up by 500 euros");
    await addKept("snake_case names", { sourceKey: "manual", item: { sourceLabel: "A LinkedIn post" } });
    for (const state of ["new", "discarded", "filtered", "expired"] as const) {
      await addKept(`Unkept ${state}`, { item: { state } });
    }
  });

  afterAll(async () => {
    await closeTestDb(db);
  });

  it("finds words of the title, the summary, the tags and the source, whatever the case and the accents", async () => {
    expect(await titles("elan")).toEqual(["Élan des équipes"]);
    expect(await titles("ÉQUIPE")).toEqual(["Élan des équipes"]);
    expect(await titles("deploiements")).toEqual(["Élan des équipes"]);
    expect(await titles("apex")).toEqual(["Record-triggered flows"]);
    expect(await titles("developpeurs")).toHaveLength(4);
    expect(await titles("linkedin")).toEqual(["snake_case names"]);
  });

  it("needs every word, each in any of the fields", async () => {
    expect(await titles("rapides élan developpeurs release")).toEqual(["Élan des équipes"]);
    expect(await titles("élan apex")).toEqual([]);
  });

  it("reads a hyphen as a space, in the words and in the texts", async () => {
    for (const q of ["record-triggered", "record triggered", "Record‑Triggered"]) {
      expect(await titles(q), q).toEqual(["Record-triggered flows"]);
    }
    expect(await titles("release-notes")).toEqual(["Élan des équipes"]);
    // Side by side, but one ends a field and the other starts the next.
    expect(await titles("equipes-les")).toEqual([]);
  });

  it("takes the special characters of a search as they are", async () => {
    expect(await titles("50%")).toEqual(["Prices up by 50%"]);
    expect(await titles("%")).toEqual(["Prices up by 50%"]);
    expect(await titles("_")).toEqual(["snake_case names"]);
    for (const q of ["\\", "\\%", "'; drop table items; --", "{a,b}", "$1", ".*", "(", "\u{1F600}"]) {
      expect(await titles(q), q).toEqual([]);
    }
  });

  it("only finds kept items, and none of what the public pages keep to themselves", async () => {
    expect(await titles("unkept")).toEqual([]);
    // The excerpt, the terms and axes found in it, the source an item added by hand stands under, the members.
    for (const q of ["okapi", "narwhal", "handmade", "alice", "quagga"]) {
      expect(await titles(q), q).toEqual([]);
    }
  });

  it("answers the same for a word of the excerpt as for a word found nowhere", async () => {
    const nowhere = await search("xylophone");

    expect(nowhere).toEqual({ items: [], total: 0, packTotal: 5 });
    expect(await search("zanzibar")).toEqual(nowhere);
    expect(await search("elan zanzibar")).toEqual(nowhere);
    expect(await search("zanz")).toEqual(nowhere);
  });

  it("never reads the excerpt, nor the terms and axes found in it", () => {
    const { sql } = new PgDialect().sqlToQuery(matchesPublicSearch("zanzibar")!);

    expect(sql).toContain('"items"."title"');
    expect(sql).not.toMatch(/excerpt|matched_terms|"items"\."axes"/);
  });

  it("folds the text once, however many words are typed", () => {
    const { sql } = new PgDialect().sqlToQuery(matchesPublicSearch("a b c d e f g h i j k l m n o p")!);

    expect(sql.match(/regexp_replace/g)).toHaveLength(1);
  });

  it("combines with the other filters and the pages", async () => {
    expect(await titles("developpeurs", { axis: "security" })).toEqual(["Record-triggered flows"]);
    expect(await titles("prices", { tag: "flow" })).toEqual([]);
    expect(await search("prices")).toMatchObject({ total: 2, packTotal: 5 });
    expect(await search("prices", { page: 2 })).toMatchObject({ items: [], total: 2, packTotal: 5 });
  });
});
