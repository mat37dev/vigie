import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { user } from "@/db/auth-schema";
import { items, itemSheets, type NewItem, type NewItemSheet, packs } from "@/db/schema";
import { getPublicItem, getPublicPack, listPublicItems } from "@/public/queries";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack, addUser } from "../helpers/inbox";

const PACK = "salesforce";
const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date(Date.UTC(2026, 11, 8, 12, 0, 0));
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY);
/** A feed excerpt no public result may carry. */
const EXCERPT = "PRIVATE-EXCERPT-7f3a: the feed's own words";

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  await addPack(db, PACK, [
    { key: "en-feed", lang: "en", name: "English feed" },
    { key: "fr-feed", lang: "fr", name: "French feed" },
    { key: "manual", type: "manual", lang: "en", name: "Added by hand", owner: "vigie" },
  ]);
  await addUser(db, "alice");
  await db.update(user).set({ name: "Alice Martin" }).where(eq(user.id, "alice"));
});

afterEach(async () => {
  await closeTestDb(db);
});

const SHEET: Omit<NewItemSheet, "itemId"> = {
  summary: "What changed.",
  summaryLang: "en",
  authorIdentity: true,
  intention: true,
  freshness: false,
  evidence: true,
  crossChecked: false,
  relevance: true,
  impact: "medium",
  impactNote: "It matters.",
  axis: "components",
  tags: [],
  links: [],
  authorId: "alice",
};

/** Inserts an item in `state` (retained unless said otherwise) with a sheet; returns its id. */
async function addKept(
  options: { decidedAt?: Date; sourceKey?: string; pack?: string; item?: Partial<NewItem>; sheet?: Partial<NewItemSheet> } = {},
): Promise<number> {
  const id = await addItem(db, options.pack ?? PACK, {
    sourceKey: options.sourceKey ?? "en-feed",
    state: "retained",
    decidedBy: "alice",
    decidedAt: options.decidedAt ?? daysAgo(1),
    excerpt: EXCERPT,
    ...options.item,
  });
  await db.insert(itemSheets).values({ itemId: id, ...SHEET, ...options.sheet });
  return id;
}

const ids = (result: { items: Array<{ id: number }> }) => result.items.map((entry) => entry.id);

describe("getPublicPack", () => {
  it("returns the pack with its configuration, or null for an unknown id", async () => {
    const pack = await getPublicPack(db, PACK);

    expect(pack?.id).toBe(PACK);
    expect(pack?.config.axes.map((axis) => axis.id)).toEqual(["components"]);
    expect(await getPublicPack(db, "unknown")).toBeNull();
  });

  it("still returns an archived pack, with the date it was archived", async () => {
    expect((await getPublicPack(db, PACK))?.archivedAt).toBeNull();
    const when = new Date("2026-12-10T08:00:00Z");
    await db.update(packs).set({ archivedAt: when }).where(eq(packs.id, PACK));

    expect((await getPublicPack(db, PACK))?.archivedAt).toEqual(when);
  });
});

describe("listPublicItems", () => {
  it("lists only the retained items of the pack, with the public part of their sheet", async () => {
    await addPack(db, "other");
    const kept = await addKept({
      item: { title: "A kept post", publishedAt: daysAgo(4) },
      sheet: { summary: "Line one.\nLine two.", summaryLang: "fr", impact: "high", tags: ["lwc", "release"] },
    });
    await addKept({ pack: "other", sourceKey: "feed" });
    // The other states, even with a sheet left by an earlier keep, are not public.
    for (const state of ["new", "discarded", "filtered"] as const) {
      await addKept({ item: { state } });
    }

    const result = await listPublicItems(db, { packId: PACK, page: 1 });

    expect(ids(result)).toEqual([kept]);
    expect(result.total).toBe(1);
    expect(result.packTotal).toBe(1);
    // Exactly these fields: no excerpt, no author, no review.
    expect(result.items[0]).toEqual({
      id: kept,
      title: "A kept post",
      url: expect.any(String),
      sourceName: "English feed",
      lang: "en",
      format: "article",
      publishedAt: daysAgo(4),
      collectedAt: expect.any(Date),
      decidedAt: daysAgo(1),
      summary: "Line one.\nLine two.",
      summaryLang: "fr",
      score: 4,
      impact: "high",
      axis: "components",
      tags: ["lwc", "release"],
      keptBy: "Alice",
    });
  });

  it("never returns the feed excerpt or the members", async () => {
    await addKept();
    await addKept({ sourceKey: "manual", item: { sourceLabel: "A LinkedIn post", addedBy: "alice" } });

    const serialized = JSON.stringify(await listPublicItems(db, { packId: PACK, page: 1 }));

    expect(serialized).not.toContain("PRIVATE-EXCERPT");
    expect(serialized).not.toContain("alice");
  });

  it("names who kept an item by their first name only", async () => {
    await addKept();

    const result = await listPublicItems(db, { packId: PACK, page: 1 });

    expect(result.items[0].keptBy).toBe("Alice");
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain("Martin");
    expect(serialized).not.toContain("alice@");
  });

  it("drops the name once the account is gone", async () => {
    await addKept();
    await db.delete(user).where(eq(user.id, "alice"));

    expect((await listPublicItems(db, { packId: PACK, page: 1 })).items[0].keptBy).toBeNull();
  });

  it("forgets an item sent back to the inbox, and its name with it", async () => {
    const id = await addKept();
    await db.update(items).set({ state: "new", decidedBy: null, decidedAt: null }).where(eq(items.id, id));

    const result = await listPublicItems(db, { packId: PACK, page: 1 });

    expect(result.items).toEqual([]);
    expect(await getPublicItem(db, id)).toBeNull();
  });

  it("shows the source name typed for an item added by hand, and the language chosen with it", async () => {
    const manual = await addKept({ sourceKey: "manual", item: { sourceLabel: "A LinkedIn post", lang: "fr" } });

    const result = await listPublicItems(db, { packId: PACK, page: 1 });

    expect(result.items[0]).toMatchObject({ id: manual, sourceName: "A LinkedIn post", lang: "fr" });
    expect(ids(await listPublicItems(db, { packId: PACK, page: 1, lang: "fr" }))).toEqual([manual]);
  });

  it("puts the decision most recently made first, then the highest id", async () => {
    const old = await addKept({ decidedAt: daysAgo(10), item: { publishedAt: daysAgo(0) } });
    const recent = await addKept({ decidedAt: daysAgo(1), item: { publishedAt: daysAgo(20) } });
    const sameFirst = await addKept({ decidedAt: daysAgo(5) });
    const sameSecond = await addKept({ decidedAt: daysAgo(5) });

    expect(ids(await listPublicItems(db, { packId: PACK, page: 1 }))).toEqual([recent, sameSecond, sameFirst, old]);
  });

  it("filters by axis, by a whole tag, by the language of the item and by period", async () => {
    const components = await addKept({ sheet: { axis: "components" } });
    const security = await addKept({ sheet: { axis: "security", tags: ["release", "lwc"] } });
    await addKept({ sheet: { tags: ["lwc-tools"] } });
    const french = await addKept({ sourceKey: "en-feed", item: { lang: "fr" }, decidedAt: daysAgo(3) });
    const old = await addKept({ decidedAt: daysAgo(40) });

    expect(ids(await listPublicItems(db, { packId: PACK, page: 1, axis: "security" }))).toEqual([security]);
    expect(ids(await listPublicItems(db, { packId: PACK, page: 1, tag: "lwc" }))).toEqual([security]);
    expect(ids(await listPublicItems(db, { packId: PACK, page: 1, lang: "fr" }))).toEqual([french]);
    const recent = await listPublicItems(db, { packId: PACK, page: 1, since: daysAgo(30) });
    expect(ids(recent)).not.toContain(old);
    expect(ids(recent)).toContain(components);
    expect(recent.total).toBe(4);
    expect(recent.packTotal).toBe(5);
  });

  it("combines the filters", async () => {
    const match = await addKept({ sourceKey: "fr-feed", item: { lang: "fr" }, decidedAt: daysAgo(3), sheet: { axis: "security", tags: ["lwc"] } });
    // Each of these misses exactly one filter.
    await addKept({ sourceKey: "en-feed", decidedAt: daysAgo(3), sheet: { axis: "security", tags: ["lwc"] } });
    await addKept({ sourceKey: "fr-feed", item: { lang: "fr" }, decidedAt: daysAgo(40), sheet: { axis: "security", tags: ["lwc"] } });
    await addKept({ sourceKey: "fr-feed", item: { lang: "fr" }, decidedAt: daysAgo(3), sheet: { axis: "components", tags: ["lwc"] } });
    await addKept({ sourceKey: "fr-feed", item: { lang: "fr" }, decidedAt: daysAgo(3), sheet: { axis: "security", tags: ["apex"] } });

    const result = await listPublicItems(db, {
      packId: PACK,
      page: 1,
      axis: "security",
      tag: "lwc",
      lang: "fr",
      since: daysAgo(30),
    });

    expect(ids(result)).toEqual([match]);
    expect(result.total).toBe(1);
    expect(result.packTotal).toBe(5);
  });

  describe("pagination", () => {
    let kept: number[];

    beforeEach(async () => {
      kept = [];
      for (let index = 0; index < 45; index++) {
        // Item 0 was kept last.
        kept.push(await addKept({ decidedAt: new Date(NOW.getTime() - index * 60_000) }));
      }
    });

    it("pages hold 20 items and the totals stay the full count", async () => {
      const pages = await Promise.all([1, 2, 3].map((page) => listPublicItems(db, { packId: PACK, page })));

      expect(pages.map(ids)).toEqual([kept.slice(0, 20), kept.slice(20, 40), kept.slice(40)]);
      expect(pages[1].total).toBe(45);
      expect(pages[1].packTotal).toBe(45);
    });

    it("takes a shorter page, and still counts every item", async () => {
      const short = await listPublicItems(db, { packId: PACK, page: 1, limit: 2 });

      expect(ids(short)).toEqual(kept.slice(0, 2));
      expect(short).toMatchObject({ total: 45, packTotal: 45 });
      expect(ids(await listPublicItems(db, { packId: PACK, page: 2, limit: 2 }))).toEqual(kept.slice(2, 4));

      const since = new Date(NOW.getTime() - 9 * 60_000);
      const recent = await listPublicItems(db, { packId: PACK, page: 1, limit: 2, since });
      expect(ids(recent)).toEqual(kept.slice(0, 2));
      expect(recent).toMatchObject({ total: 10, packTotal: 45 });
    });

    it("a page beyond the end is empty, and a page below 1 or not an integer is page 1", async () => {
      expect((await listPublicItems(db, { packId: PACK, page: 4 })).items).toEqual([]);
      for (const page of [0, -2, 1.5, Number.NaN]) {
        expect(ids(await listPublicItems(db, { packId: PACK, page }))).toEqual(kept.slice(0, 20));
      }
    });
  });
});

describe("getPublicItem", () => {
  it("returns a retained item with its pack and its sheet, without the excerpt or the author", async () => {
    const id = await addKept({
      item: { title: "A kept post", url: "https://example.com/kept", publishedAt: daysAgo(4) },
      sheet: { tags: ["lwc"], links: ["https://example.org/a"], impactNote: "It changes the build." },
    });

    const item = await getPublicItem(db, id);

    expect(item).toEqual({
      id,
      title: "A kept post",
      url: "https://example.com/kept",
      sourceName: "English feed",
      format: "article",
      publishedAt: daysAgo(4),
      collectedAt: expect.any(Date),
      decidedAt: daysAgo(1),
      pack: { id: PACK, config: expect.objectContaining({ id: PACK }), archivedAt: null },
      summary: "What changed.",
      summaryLang: "en",
      criteria: {
        authorIdentity: true,
        intention: true,
        freshness: false,
        evidence: true,
        crossChecked: false,
        relevance: true,
      },
      score: 4,
      impact: "medium",
      impactNote: "It changes the build.",
      axis: "components",
      tags: ["lwc"],
      links: ["https://example.org/a"],
      keptBy: "Alice",
    });
    expect(JSON.stringify(item)).not.toContain("PRIVATE-EXCERPT");
    expect(JSON.stringify(item)).not.toContain("alice");
  });

  it("shows the source name typed for an item added by hand", async () => {
    const id = await addKept({ sourceKey: "manual", item: { sourceLabel: "A LinkedIn post" } });

    expect((await getPublicItem(db, id))?.sourceName).toBe("A LinkedIn post");
  });

  it("returns null for an item that is not retained, even with a sheet, and for an unknown id", async () => {
    for (const state of ["new", "discarded", "filtered"] as const) {
      const id = await addKept({ item: { state } });
      expect(await getPublicItem(db, id), state).toBeNull();
    }
    expect(await getPublicItem(db, 999_999)).toBeNull();
  });

  it("returns null for a retained item without a sheet", async () => {
    const id = await addItem(db, PACK, { sourceKey: "en-feed", state: "retained", decidedAt: daysAgo(1) });

    expect(await getPublicItem(db, id)).toBeNull();
  });
});
