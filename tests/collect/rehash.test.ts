import { asc, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sha256, urlHash } from "@/collect/normalize";
import { parseRehashArgs, planRehash, renderRehash, runRehash, type RehashItem, type RehashPlan } from "@/collect/rehash";
import type { Db } from "@/db/client";
import {
  articleItems,
  articles,
  digestItems,
  digests,
  itemReads,
  items,
  itemSheets,
  sheetReviews,
  type Item,
  type NewItem,
} from "@/db/schema";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack, addUser } from "../helpers/inbox";

const FORMS = ["http://ex.com/a", "https://www.ex.com/a", "https://ex.com/a?trk=1", "http://www.ex.com/a?_hsmi=2"];
const HASH = urlHash("https://ex.com/a");

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  await addPack(db, "sf", [{ key: "a" }, { key: "b" }, { key: "c" }]);
  await addUser(db, "alice");
  await addUser(db, "bob");
});

afterEach(async () => {
  await closeTestDb(db);
});

/** An item stored under the hash of its whole address, as before. */
function put(url: string, overrides: Partial<NewItem> & { sourceKey?: string } = {}, pack = "sf"): Promise<number> {
  return addItem(db, pack, { sourceKey: "a", url, urlHash: sha256(url), ...overrides });
}

async function all(): Promise<Item[]> {
  return db.select().from(items).orderBy(asc(items.id));
}

async function row(id: number): Promise<Item | undefined> {
  return (await db.select().from(items).where(eq(items.id, id)))[0];
}

async function addSheet(itemId: number): Promise<void> {
  await db.insert(itemSheets).values({
    itemId,
    summary: "A summary",
    summaryLang: "en",
    authorIdentity: true,
    intention: true,
    freshness: true,
    evidence: true,
    crossChecked: false,
    relevance: true,
    impact: "low",
    impactNote: "Small",
    axis: "components",
    authorId: "alice",
  });
}

async function addArticleCiting(itemId: number): Promise<void> {
  const [article] = await db.insert(articles).values({ packId: "sf", slug: `s-${itemId}`, title: "T", lang: "en" }).returning();
  await db.insert(articleItems).values({ articleId: article.id, itemId, position: 1 });
}

async function addDigestCiting(itemId: number): Promise<void> {
  const [digest] = await db.insert(digests).values({ packId: "sf", week: "2026-12-07", title: "T", lang: "en" }).returning();
  await db.insert(digestItems).values({ digestId: digest.id, itemId, position: 1 });
}

const removedIds = (plan: RehashPlan) => plan.groups.flatMap((group) => group.removed.map((item) => item.id));
const apartIds = (plan: RehashPlan) => plan.groups.flatMap((group) => group.apart.map((item) => item.id));

describe("runRehash", () => {
  it("writes nothing in a dry run", async () => {
    await put(FORMS[0]);
    await put(FORMS[1]);
    const before = await all();
    const plan = await runRehash(db, false);
    expect(plan.hashes).toHaveLength(1);
    expect(removedIds(plan)).toHaveLength(1);
    expect(await all()).toEqual(before);
  });

  it("gives every item its current hash and changes nothing else", async () => {
    await put("https://www.ex.com/1");
    await put("http://ex.com/2", { state: "retained" });
    await put("https://ex.com/3?mkt_tok=1", { state: "filtered" });
    await put("https://ex.com/4", { state: "discarded" });
    const before = await all();
    const plan = await runRehash(db, true);
    expect(plan).toMatchObject({ examined: 4, groups: [] });
    expect(plan.hashes).toHaveLength(3);
    expect(await all()).toEqual(before.map((item) => ({ ...item, urlHash: urlHash(item.url) })));
  });

  it("keeps the oldest of equal items and merges the other sources, each once", async () => {
    const oldest = await put(FORMS[0], { sourceKey: "a", alsoSeenIn: ["sf/b"] });
    await put(FORMS[1], { sourceKey: "b", alsoSeenIn: ["sf/a", "sf/gone"] });
    await put(FORMS[2], { sourceKey: "a" });
    await put(FORMS[3], { sourceKey: "c" });
    const before = await row(oldest);

    await runRehash(db, true);

    expect(await all()).toEqual([{ ...before, urlHash: HASH, alsoSeenIn: ["sf/b", "sf/gone", "sf/c"] }]);
  });

  it("changes nothing when run again", async () => {
    await put(FORMS[0], { state: "retained" });
    await put(FORMS[1], { state: "retained" });
    await put(FORMS[2]);
    await put("https://www.ex.com/z");
    await runRehash(db, true);
    const before = await all();
    const again = await runRehash(db, true);
    expect(again.hashes).toEqual([]);
    expect(removedIds(again)).toEqual([]);
    expect(await all()).toEqual(before);
  });

  it("does not merge the items of two packs", async () => {
    await addPack(db, "web", [{ key: "a" }]);
    await put(FORMS[0]);
    await put(FORMS[1], {}, "web");
    expect((await runRehash(db, true)).groups).toEqual([]);
    expect((await all()).map((item) => item.urlHash)).toEqual([HASH, HASH]);
  });

  it.each([
    ["retained", "new"],
    ["retained", "discarded"],
    ["discarded", "new"],
    ["discarded", "filtered"],
    ["discarded", "expired"],
    ["retained", "expired"],
    ["new", "filtered"],
    ["new", "expired"],
    ["expired", "filtered"],
  ] as const)("keeps a newer %s item rather than an older %s one", async (state, older) => {
    await put(FORMS[0], { state: older, sourceKey: "a" });
    const kept = await put(FORMS[1], { state, sourceKey: "b", decidedBy: "alice", title: "Kept" });
    await runRehash(db, true);
    expect(await all()).toMatchObject([{ id: kept, state, urlHash: HASH, title: "Kept", decidedBy: "alice", alsoSeenIn: ["sf/a"] }]);
  });

  it.each([
    ["has a sheet", addSheet],
    ["has a review", async (itemId: number) => void (await db.insert(sheetReviews).values({ itemId, requestedBy: "alice" }))],
    ["is cited by an article", addArticleCiting],
    ["is cited by a digest", addDigestCiting],
    ["was added by hand", async (id: number) => void (await db.update(items).set({ addedBy: "bob" }).where(eq(items.id, id)))],
  ])("keeps the newer item when it %s", async (_, work) => {
    await put(FORMS[0]);
    const kept = await put(FORMS[1]);
    await work(kept);
    await runRehash(db, true);
    expect(await all()).toMatchObject([{ id: kept, urlHash: HASH }]);
    const linked = [itemSheets, sheetReviews, articleItems, digestItems].map((table) => db.select({ id: table.itemId }).from(table));
    for (const found of await Promise.all(linked)) expect(found.every(({ id }) => id === kept)).toBe(true);
  });

  it("keeps the item of the manual source whose author is gone", async () => {
    await addPack(db, "web", [{ key: "a" }, { key: "manual", type: "manual" }]);
    await put(FORMS[0], {}, "web");
    const kept = await put(FORMS[1], { sourceKey: "manual" }, "web");
    await runRehash(db, true);
    expect((await all()).map((item) => item.id)).toEqual([kept]);
  });

  it("never removes an item with work: a second one stays apart, whole, and the rest is merged", async () => {
    const cited = await put(FORMS[0], { state: "retained" });
    await addSheet(cited);
    await addArticleCiting(cited);
    const second = await put(FORMS[1], { state: "retained", sourceKey: "b" });
    await addSheet(second);
    await put(FORMS[2], { sourceKey: "c" });
    const before = await row(second);

    const plan = await runRehash(db, true);

    expect(apartIds(plan)).toEqual([second]);
    expect(await all()).toHaveLength(2);
    expect(await row(cited)).toMatchObject({ urlHash: HASH, alsoSeenIn: ["sf/c"] });
    expect(await row(second)).toEqual(before);
    expect(await db.select().from(itemSheets)).toHaveLength(2);
    expect(await db.select().from(articleItems)).toHaveLength(1);
  });

  it("leaves apart a discard that would be lost to an item still to sort", async () => {
    const discarded = await put(FORMS[0], { state: "discarded", decidedBy: "alice" });
    const kept = await put(FORMS[1]);
    await addSheet(kept);
    const plan = await runRehash(db, true);
    expect(apartIds(plan)).toEqual([discarded]);
    expect(await row(discarded)).toMatchObject({ state: "discarded", decidedBy: "alice" });
    expect(await row(kept)).toMatchObject({ state: "new", urlHash: HASH });
  });

  it.each(["new", "discarded"] as const)("neither loses the work on an expired item nor lets it replace a %s one", async (state) => {
    const expired = await put(FORMS[0], { state: "expired", excerpt: "" });
    await addSheet(expired);
    const kept = await put(FORMS[1], { state });
    const plan = await runRehash(db, true);
    expect(apartIds(plan)).toEqual([expired]);
    expect(await row(kept)).toMatchObject({ state, urlHash: HASH });
    expect((await row(expired))?.state).toBe("expired");
    expect(await db.select().from(itemSheets)).toHaveLength(1);
  });

  it("keeps the last return to the inbox of the items to sort, so the link is not cut short", async () => {
    const back = new Date("2026-12-20T00:00:00Z");
    const kept = await put(FORMS[0]);
    await put(FORMS[1], { inboxSince: back });
    await put(FORMS[2], { inboxSince: new Date("2026-12-10T00:00:00Z") });
    await put(FORMS[3], { state: "expired", inboxSince: new Date("2026-12-25T00:00:00Z") });
    await runRehash(db, true);
    expect(await all()).toMatchObject([{ id: kept, state: "new", inboxSince: back }]);
  });

  it("moves the hash to the kept item when one left apart holds it", async () => {
    // Added by hand and stored under the current hash; the retained one is worth more.
    const holder = await put("https://ex.com/a", { addedBy: "bob" });
    const kept = await put("https://www.ex.com/a", { state: "retained" });
    await runRehash(db, true);
    expect((await row(kept))?.urlHash).toBe(HASH);
    expect((await row(holder))?.urlHash).not.toBe(HASH);
    expect((await runRehash(db, true)).hashes).toEqual([]);
  });

  it("moves the read marks to the kept item, once per member", async () => {
    const kept = await put(FORMS[0]);
    const other = await put(FORMS[1]);
    const early = new Date("2026-12-01T00:00:00Z");
    const late = new Date("2026-12-05T00:00:00Z");
    await db.insert(itemReads).values([
      { itemId: kept, userId: "alice", readAt: late },
      { itemId: other, userId: "alice", readAt: early },
      { itemId: other, userId: "bob", readAt: early },
    ]);
    await runRehash(db, true);
    expect(await db.select().from(itemReads).orderBy(asc(itemReads.userId))).toEqual([
      { itemId: kept, userId: "alice", readAt: late },
      { itemId: kept, userId: "bob", readAt: early },
    ]);
  });

  it("writes nothing at all when one write fails", async () => {
    await put(FORMS[0]);
    await put(FORMS[1]);
    await put("https://www.ex.com/z");
    const before = await all();
    await db.execute("create function refuse() returns trigger language plpgsql as $$ begin raise exception 'no'; end $$");
    await db.execute("create trigger refuse before update of url_hash on items for each row execute function refuse()");
    await expect(runRehash(db, true)).rejects.toThrow();
    expect(await all()).toEqual(before);
  });

  it("handles more items than one statement takes", async () => {
    await db.insert(items).values(
      Array.from({ length: 1005 }, (_, index) => {
        const url = `https://www.ex.com/n/${index}`;
        return { packId: "sf", sourceId: "sf/a", url, urlHash: sha256(url), title: `N ${index}`, excerpt: "", lang: "en" as const };
      }),
    );
    expect((await runRehash(db, true)).hashes).toHaveLength(1005);
    expect((await planRehash(db)).hashes).toEqual([]);
  });

  it("does nothing on an empty database", async () => {
    expect(await runRehash(db, true)).toEqual({ examined: 0, hashes: [], groups: [] });
  });
});

function item(overrides: Partial<RehashItem>): RehashItem {
  return { id: 1, packId: "sf", sourceId: "sf/a", url: "", urlHash: "", title: "A title", state: "new", alsoSeenIn: [], inboxSince: null, hasWork: false, ...overrides };
}

describe("renderRehash", () => {
  const plan: RehashPlan = {
    examined: 12,
    hashes: [{ id: 1, from: "x", to: "y" }],
    groups: [
      { kept: item({ id: 1 }), removed: [item({ id: 5, sourceId: "sf/b" }), item({ id: 6, state: "filtered" })], apart: [] },
      { kept: item({ id: 2, state: "retained", title: "Kept" }), removed: [], apart: [item({ id: 7, state: "retained" })] },
    ],
  };

  it("prints what a dry run would do and how to write it", () => {
    expect(renderRehash(plan, "dry-run").split("\n")).toEqual([
      "same link, merged (1)",
      "kept           removed                            title",
      "#1 new (sf/a)  #5 new (sf/b), #6 filtered (sf/a)  A title",
      "",
      "same link, left apart: a member worked on each (1)",
      "kept                left apart          title",
      "#2 retained (sf/a)  #7 retained (sf/a)  Kept",
      "",
      "12 items examined, 1 hash would change, 2 items would be removed",
      "Nothing was written. To write these changes, run: npm run items:rehash -- --apply",
    ]);
  });

  it("uses the past tense once applied, and says when there is nothing", () => {
    const text = renderRehash({ examined: 1, hashes: [], groups: [] }, "applied");
    expect(text).toContain("same link, merged (0)\n  none");
    expect(text.split("\n").at(-1)).toBe("1 item examined, 0 hashes changed, 0 items removed");
  });

  it("prints at most 50 rows per section", () => {
    const groups = Array.from({ length: 53 }, (_, index) => ({ kept: item({ id: index }), removed: [item({ id: 100 + index })], apart: [] }));
    expect(renderRehash({ examined: 106, hashes: [], groups }, "dry-run")).toContain("… and 3 more");
  });
});

describe("parseRehashArgs", () => {
  it("writes only with --apply and refuses anything else", () => {
    expect(parseRehashArgs([])).toEqual({ ok: true, apply: false });
    expect(parseRehashArgs(["--apply"])).toEqual({ ok: true, apply: true });
    expect(parseRehashArgs(["--aply"])).toEqual({ ok: false, message: 'Unexpected argument "--aply"' });
    expect(parseRehashArgs(["--apply", "sf"])).toEqual({ ok: false, message: 'Unexpected argument "sf"' });
  });
});
