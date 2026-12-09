import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PublicSourceList } from "@/components/public-source-list";
import type { Db } from "@/db/client";
import type { ItemState } from "@/db/schema";
import { axisKeywords, formatRate, groupPublicSources } from "@/public/method";
import { publicMethodPath } from "@/public/params";
import { getPublicPack, listPublicSources, type PublicSource } from "@/public/queries";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack } from "../helpers/inbox";

const PACK = "salesforce";
const REMOVED_AT = new Date(Date.UTC(2026, 10, 3, 9, 0, 0));
/** Private values no public result may carry. */
const OWNER = "secret-owner-42";
const ERROR = "PRIVATE-ERROR-9c1e: feed answered 500";

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  await addPack(db, PACK, [
    { key: "blog", name: "Release blog", category: "official", method: "push", lang: "en", owner: OWNER },
    {
      key: "forum",
      name: "Community forum",
      category: "communities",
      method: "pull",
      lang: "fr",
      owner: OWNER,
      lastRunAt: new Date(),
      lastStatus: "error",
      lastError: ERROR,
    },
    { key: "alerts", name: "Alerts", category: "search", method: "pull", lang: "en", owner: OWNER },
    { key: "old", name: "Old newsletter", category: "press", method: "push", lang: "en", owner: OWNER, removedAt: REMOVED_AT },
    // Stored as the manual source is: an interface name, no owner, a pull search.
    { key: "manual", type: "manual", name: "Manual", category: "search", method: "pull", lang: "fr", owner: "", url: "" },
  ]);
});

afterEach(async () => {
  await closeTestDb(db);
});

async function addItems(sourceKey: string, state: ItemState, count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await addItem(db, PACK, { sourceKey, state });
  }
}

const byId = (sources: PublicSource[]) => new Map(sources.map((source) => [source.id, source]));

describe("listPublicSources", () => {
  it("counts the kept items out of the sorted ones, leaving new and filtered items out", async () => {
    await addItems("blog", "retained", 3);
    await addItems("blog", "discarded", 9);
    await addItems("blog", "new", 5);
    await addItems("blog", "filtered", 20);
    await addItems("forum", "new", 2);
    await addItems("forum", "filtered", 4);
    await addItems("old", "retained", 1);
    await addItems("old", "discarded", 1);
    await addItems("manual", "retained", 2);
    // The same source key in another pack never counts here.
    await addPack(db, "other", [{ key: "blog" }]);
    await addItem(db, "other", { sourceKey: "blog", state: "retained" });

    const sources = byId(await listPublicSources(db, PACK));

    expect(sources.get(`${PACK}/blog`)).toMatchObject({ retained: 3, sorted: 12 });
    // Items only waiting or filtered: nothing has been sorted.
    expect(sources.get(`${PACK}/forum`)).toMatchObject({ retained: 0, sorted: 0 });
    expect(sources.get(`${PACK}/alerts`)).toMatchObject({ retained: 0, sorted: 0 });
    expect(sources.get(`${PACK}/old`)).toMatchObject({ retained: 1, sorted: 2, removedAt: REMOVED_AT });
    expect(sources.get(`${PACK}/manual`)).toMatchObject({ manual: true, retained: 2, sorted: 2 });
    expect(sources.size).toBe(5);
  });

  it("gives what a source is, and nothing private: no owner, address, error or run", async () => {
    const sources = await listPublicSources(db, PACK);

    expect(Object.keys(sources[0]).sort()).toEqual(
      ["category", "id", "lang", "manual", "method", "name", "removedAt", "retained", "sorted"].sort(),
    );
    expect(byId(sources).get(`${PACK}/blog`)).toEqual({
      id: `${PACK}/blog`,
      name: "Release blog",
      manual: false,
      lang: "en",
      category: "official",
      method: "push",
      removedAt: null,
      retained: 0,
      sorted: 0,
    });
    const text = JSON.stringify(sources);
    expect(text).not.toContain(OWNER);
    expect(text).not.toContain(ERROR);
    expect(text).not.toContain("example.com");
  });

  it("is empty for an unknown pack, which has no page either", async () => {
    expect(await listPublicSources(db, "unknown")).toEqual([]);
    expect(await getPublicPack(db, "unknown")).toBeNull();
  });
});

describe("groupPublicSources", () => {
  it("groups the current sources by category in the pack files' order, the manual one last among the searches", async () => {
    const { categories } = groupPublicSources(await listPublicSources(db, PACK));

    expect(categories.map((group) => [group.category, group.sources.map((source) => source.id)])).toEqual([
      ["communities", [`${PACK}/forum`]],
      ["official", [`${PACK}/blog`]],
      ["search", [`${PACK}/alerts`, `${PACK}/manual`]],
    ]);
  });

  it("puts the manual source among the searches whatever its stored category", () => {
    const manual: PublicSource = {
      id: `${PACK}/manual`,
      name: "Manual",
      manual: true,
      lang: "en",
      category: "press",
      method: "pull",
      removedAt: null,
      retained: 0,
      sorted: 0,
    };

    expect(groupPublicSources([manual]).categories).toEqual([{ category: "search", sources: [manual] }]);
  });

  it("lists the removed sources apart, the latest removal first", async () => {
    await addPack(db, "two", [
      { key: "a", removedAt: new Date(Date.UTC(2026, 0, 1)) },
      { key: "b", removedAt: new Date(Date.UTC(2026, 5, 1)) },
      { key: "c" },
    ]);

    const salesforce = groupPublicSources(await listPublicSources(db, PACK));
    expect(salesforce.removed.map((source) => source.id)).toEqual([`${PACK}/old`]);
    expect(salesforce.categories.some((group) => group.category === "press")).toBe(false);

    const two = groupPublicSources(await listPublicSources(db, "two"));
    expect(two.removed.map((source) => source.id)).toEqual(["two/b", "two/a"]);
    expect(two.categories).toEqual([{ category: "press", sources: [expect.objectContaining({ id: "two/c" })] }]);
  });
});

describe("formatRate", () => {
  it("writes a whole percentage for the locale, or a dash when nothing was sorted", () => {
    expect(formatRate(0.25, "en")).toBe("25%");
    expect(formatRate(1 / 3, "fr")).toMatch(/^33\s%$/u);
    expect(formatRate(null, "en")).toBe("—");
  });
});

describe("axisKeywords", () => {
  it("counts the distinct keywords of both languages and gives a few, the page's language first", () => {
    const keywords = { fr: ["composant", "LWC", "aura"], en: ["component", "lwc", "aura", "slot", "shadow dom"] };

    expect(axisKeywords(keywords, "en", 3)).toEqual({ count: 6, examples: ["component", "lwc", "aura"], more: 3 });
    expect(axisKeywords(keywords, "fr", 3)).toEqual({ count: 6, examples: ["composant", "LWC", "aura"], more: 3 });
    expect(axisKeywords({ fr: [], en: [] }, "fr")).toEqual({ count: 0, examples: [], more: 0 });
  });

  it("shows a prefix keyword with an ellipsis instead of its star", () => {
    expect(axisKeywords({ fr: [], en: ["agent*", "c*sharp"] }, "en").examples).toEqual(["agent…", "c*sharp"]);
  });
});

describe("PublicSourceList", () => {
  it("shows the name, the facts, the rate and its counts as text, and no private value", async () => {
    await addItems("blog", "retained", 1);
    await addItems("blog", "discarded", 3);
    const sources = await listPublicSources(db, PACK);
    const html = renderToStaticMarkup(
      createElement(PublicSourceList, {
        sources: sources.map((source) => ({
          id: source.id,
          name: source.name,
          details: [source.lang, source.method],
          rate: source.sorted === 0 ? null : source.retained / source.sorted,
          rateLabel: formatRate(source.sorted === 0 ? null : source.retained / source.sorted, "en"),
          countsLabel: `${source.retained} kept out of ${source.sorted} sorted`,
        })),
      }),
    );

    expect(html).toContain("Release blog");
    expect(html).toContain("25%");
    expect(html).toContain("1 kept out of 4 sorted");
    expect(html).toContain("width:25%");
    expect(html).not.toContain(OWNER);
    expect(html).not.toContain(ERROR);
  });

  it("renders a name as text, never as markup", () => {
    const html = renderToStaticMarkup(
      createElement(PublicSourceList, {
        sources: [{ id: "x", name: "<img src=x onerror=alert(1)>", details: [], rate: null, rateLabel: "—", countsLabel: "Nothing sorted yet" }],
      }),
    );

    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
  });
});

describe("publicMethodPath", () => {
  it("is the pack's address followed by /method", () => {
    expect(publicMethodPath("fr", "design-web")).toBe("/fr/packs/design-web/method");
  });
});
