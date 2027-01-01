import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { user } from "@/db/auth-schema";
import type { Db } from "@/db/client";
import { items, itemSheets, type NewItem, type NewItemSheet } from "@/db/schema";
import { listMembers, listRetained, listRetainedTags } from "@/retained/queries";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack, addUser } from "../helpers/inbox";

const PACK = "salesforce";
const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date(Date.UTC(2026, 11, 8, 12, 0, 0));
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY);

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  // Two sources, one per language.
  await addPack(db, PACK, [
    { key: "en-feed", lang: "en", name: "English feed" },
    { key: "fr-feed", lang: "fr", name: "French feed" },
  ]);
  await addUser(db, "alice");
  await addUser(db, "bruno");
});

afterEach(async () => {
  await closeTestDb(db);
});

/** Inserts a retained item kept `decidedAt`, with a sheet; returns its id. */
async function addRetained(
  options: {
    decidedAt?: Date;
    sourceKey?: string;
    pack?: string;
    item?: Partial<NewItem>;
    sheet?: Partial<NewItemSheet>;
  } = {},
): Promise<number> {
  const id = await addItem(db, options.pack ?? PACK, {
    sourceKey: options.sourceKey ?? "en-feed",
    state: "retained",
    decidedBy: "alice",
    decidedAt: options.decidedAt ?? daysAgo(1),
    ...options.item,
  });
  await db.insert(itemSheets).values({
    itemId: id,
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
    ...options.sheet,
  });
  return id;
}

const ids = (result: { items: Array<{ id: number }> }) => result.items.map((entry) => entry.id);

describe("listRetained", () => {
  it("lists only the retained items of the pack, with their sheet", async () => {
    await addPack(db, "other");
    const kept = await addRetained({
      item: { title: "A kept post", publishedAt: daysAgo(4) },
      sheet: { summary: "Line one.\nLine two.", impact: "high", tags: ["lwc", "release"] },
    });
    await addRetained({ pack: "other", sourceKey: "feed" });
    // The other states, even with a sheet left by an earlier keep, are not listed.
    for (const state of ["new", "discarded", "filtered"] as const) {
      const id = await addItem(db, PACK, { sourceKey: "en-feed", state });
      await db.insert(itemSheets).values({
        itemId: id,
        summary: "Old sheet.",
        summaryLang: "en",
        authorIdentity: false,
        intention: false,
        freshness: false,
        evidence: false,
        crossChecked: false,
        relevance: false,
        impact: "low",
        impactNote: "No.",
        axis: "components",
      });
    }

    const result = await listRetained(db, { packId: PACK, page: 1 });

    expect(ids(result)).toEqual([kept]);
    expect(result.total).toBe(1);
    expect(result.packTotal).toBe(1);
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
      score: 4,
      impact: "high",
      axis: "components",
      tags: ["lwc", "release"],
      authorName: "Member alice",
      review: null,
    });
  });

  it("puts the decision most recently made first, then the highest id", async () => {
    const old = await addRetained({ decidedAt: daysAgo(10), item: { publishedAt: daysAgo(0) } });
    const recent = await addRetained({ decidedAt: daysAgo(1), item: { publishedAt: daysAgo(20) } });
    const sameFirst = await addRetained({ decidedAt: daysAgo(5) });
    const sameSecond = await addRetained({ decidedAt: daysAgo(5) });

    expect(ids(await listRetained(db, { packId: PACK, page: 1 }))).toEqual([recent, sameSecond, sameFirst, old]);
  });

  it("filters by axis", async () => {
    const components = await addRetained({ sheet: { axis: "components" } });
    await addRetained({ sheet: { axis: "security" } });

    const result = await listRetained(db, { packId: PACK, page: 1, axis: "components" });

    expect(ids(result)).toEqual([components]);
    expect(result.total).toBe(1);
    expect(result.packTotal).toBe(2);
  });

  it("filters by tag, matching a whole tag only", async () => {
    const tagged = await addRetained({ sheet: { tags: ["release", "lwc"] } });
    await addRetained({ sheet: { tags: ["lwc-tools"] } });
    await addRetained({ sheet: { tags: [] } });

    expect(ids(await listRetained(db, { packId: PACK, page: 1, tag: "lwc" }))).toEqual([tagged]);
  });

  it("filters by the language of the item", async () => {
    const english = await addRetained({ sourceKey: "en-feed" });
    // The language of its source does not count.
    const french = await addRetained({ sourceKey: "en-feed", item: { lang: "fr" } });

    expect(ids(await listRetained(db, { packId: PACK, page: 1, lang: "fr" }))).toEqual([french]);
    expect(ids(await listRetained(db, { packId: PACK, page: 1, lang: "en" }))).toEqual([english]);
  });

  it("filters by the author of the sheet, ignoring case", async () => {
    const byAlice = await addRetained({ sheet: { authorId: "alice" } });
    const byBruno = await addRetained({ sheet: { authorId: "bruno" } });

    expect(ids(await listRetained(db, { packId: PACK, page: 1, authorHandle: "bruno" }))).toEqual([byBruno]);
    expect(ids(await listRetained(db, { packId: PACK, page: 1, authorHandle: "ALICE" }))).toEqual([byAlice]);
  });

  it("filters by period on the decision date, the start included", async () => {
    const since = daysAgo(7);
    const atStart = await addRetained({ decidedAt: since });
    const inside = await addRetained({ decidedAt: daysAgo(2) });
    await addRetained({ decidedAt: new Date(since.getTime() - 1) });
    await addRetained({ decidedAt: daysAgo(30), item: { publishedAt: daysAgo(0) } });

    const result = await listRetained(db, { packId: PACK, page: 1, since });

    expect(ids(result)).toEqual([inside, atStart]);
    expect(result.total).toBe(2);
    expect(result.packTotal).toBe(4);
  });

  it("combines the filters", async () => {
    const match = await addRetained({
      sourceKey: "fr-feed",
      item: { lang: "fr" },
      decidedAt: daysAgo(3),
      sheet: { axis: "security", tags: ["lwc"], authorId: "bruno" },
    });
    // Each of these misses exactly one filter.
    await addRetained({ sourceKey: "en-feed", decidedAt: daysAgo(3), sheet: { axis: "security", tags: ["lwc"], authorId: "bruno" } });
    await addRetained({ sourceKey: "fr-feed", item: { lang: "fr" }, decidedAt: daysAgo(40), sheet: { axis: "security", tags: ["lwc"], authorId: "bruno" } });
    await addRetained({ sourceKey: "fr-feed", item: { lang: "fr" }, decidedAt: daysAgo(3), sheet: { axis: "components", tags: ["lwc"], authorId: "bruno" } });
    await addRetained({ sourceKey: "fr-feed", item: { lang: "fr" }, decidedAt: daysAgo(3), sheet: { axis: "security", tags: ["apex"], authorId: "bruno" } });
    await addRetained({ sourceKey: "fr-feed", item: { lang: "fr" }, decidedAt: daysAgo(3), sheet: { axis: "security", tags: ["lwc"], authorId: "alice" } });

    const result = await listRetained(db, {
      packId: PACK,
      page: 1,
      axis: "security",
      tag: "lwc",
      lang: "fr",
      authorHandle: "bruno",
      since: daysAgo(30),
    });

    expect(ids(result)).toEqual([match]);
    expect(result.total).toBe(1);
    expect(result.packTotal).toBe(6);
  });

  it("still lists an item whose sheet author was deleted, with no name", async () => {
    const id = await addRetained({ sheet: { authorId: "bruno" } });
    await db.delete(user).where(eq(user.id, "bruno"));

    const all = await listRetained(db, { packId: PACK, page: 1 });

    expect(ids(all)).toEqual([id]);
    expect(all.items[0].authorName).toBeNull();
    // An author filter cannot match a deleted account.
    expect((await listRetained(db, { packId: PACK, page: 1, authorHandle: "bruno" })).total).toBe(0);
  });

  describe("pagination", () => {
    let kept: number[];

    beforeEach(async () => {
      kept = [];
      for (let index = 0; index < 120; index++) {
        // Item 0 was kept last.
        kept.push(await addRetained({ decidedAt: new Date(NOW.getTime() - index * 60_000) }));
      }
    });

    it("pages hold 50 items and the totals stay the full count", async () => {
      const first = await listRetained(db, { packId: PACK, page: 1 });
      const second = await listRetained(db, { packId: PACK, page: 2 });
      const third = await listRetained(db, { packId: PACK, page: 3 });

      expect(ids(first)).toEqual(kept.slice(0, 50));
      expect(ids(second)).toEqual(kept.slice(50, 100));
      expect(ids(third)).toEqual(kept.slice(100));
      expect(second.total).toBe(120);
      expect(second.packTotal).toBe(120);
    });

    it("the total follows the filters, and a page beyond the end is empty", async () => {
      const filtered = await listRetained(db, { packId: PACK, page: 1, since: new Date(NOW.getTime() - 59.5 * 60_000) });
      const beyond = await listRetained(db, { packId: PACK, page: 4 });

      expect(filtered.total).toBe(60);
      expect(filtered.packTotal).toBe(120);
      expect(beyond.items).toEqual([]);
      expect(beyond.total).toBe(120);
    });

    it("a page below 1 or not an integer is page 1", async () => {
      for (const page of [0, -2, 1.5, Number.NaN]) {
        expect(ids(await listRetained(db, { packId: PACK, page }))).toEqual(kept.slice(0, 50));
      }
    });
  });
});

describe("listRetainedTags", () => {
  it("lists each tag of the pack's retained sheets once, in order", async () => {
    await addPack(db, "other");
    await addRetained({ sheet: { tags: ["release", "lwc"] } });
    await addRetained({ sheet: { tags: ["lwc", "apex"] } });
    await addRetained({ pack: "other", sourceKey: "feed", sheet: { tags: ["other-pack"] } });
    const back = await addRetained({ sheet: { tags: ["returned"] } });
    // Put back in the inbox: its sheet stays, but its tags are no longer offered.
    await db.update(items).set({ state: "new" }).where(eq(items.id, back));

    expect(await listRetainedTags(db, PACK)).toEqual(["apex", "lwc", "release"]);
  });
});

describe("listMembers", () => {
  it("lists every member by name with their handle", async () => {
    await addUser(db, "chloe");
    await db.update(user).set({ name: "aaron" }).where(eq(user.id, "chloe"));

    expect(await listMembers(db)).toEqual([
      { handle: "chloe", name: "aaron" },
      { handle: "alice", name: "Member alice" },
      { handle: "bruno", name: "Member bruno" },
    ]);
  });
});
