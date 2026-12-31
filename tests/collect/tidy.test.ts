import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Connector, RawEntry } from "@/collect/connectors";
import { canonicalUrl, urlHash } from "@/collect/normalize";
import { runRefilter } from "@/collect/refilter";
import { runCollect } from "@/collect/run";
import { syncPacks } from "@/collect/sync";
import {
  DISCARDED_EXCERPT_RETENTION_DAYS,
  expiresWithin,
  FILTERED_RETENTION_DAYS,
  tidyItems,
  UNSORTED_RETENTION_DAYS,
} from "@/collect/tidy";
import type { Db } from "@/db/client";
import { articleItems, articles, ITEM_STATES, items, itemSheets, packs, sources, type Item, type NewItem } from "@/db/schema";
import { discardItem, discardItems, lastDiscard, listInbox, undoDiscard } from "@/inbox/queries";
import { returnToInbox } from "@/sheets/queries";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack, addUser } from "../helpers/inbox";
import { makePack, makeSource } from "../helpers/packs";

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
/** The commands of the members are dated by the clock of the database, so the runs of this file go by the real one. */
const NOW = new Date();

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  await addPack(db, "sf", [{ key: "a" }, { key: "b" }]);
  await addUser(db, "alice");
});

afterEach(async () => {
  await closeTestDb(db);
});

const before = (days: number, minutes = 0) => new Date(NOW.getTime() - days * DAY - minutes * MINUTE);

const put = (overrides: Partial<NewItem> & { sourceKey?: string } = {}) => addItem(db, "sf", { sourceKey: "a", ...overrides });

async function rowOf(id: number): Promise<Item> {
  const [row] = await db.select().from(items).where(eq(items.id, id));
  return row;
}

async function everything(): Promise<Map<number, Item>> {
  return new Map((await db.select().from(items).orderBy(items.id)).map((row) => [row.id, row]));
}

describe("the expiry of the unsorted items", () => {
  it("is set to 60 days", () => {
    expect(UNSORTED_RETENTION_DAYS).toBe(60);
  });

  it("goes by the minute: more than 60 days expires, 60 days or less stays", async () => {
    const over = await put({ collectedAt: before(60, 1) });
    const exact = await put({ collectedAt: before(60) });
    const under = await put({ collectedAt: before(60, -1) });

    expect(await tidyItems(db, NOW)).toEqual({ filteredDeleted: 0, expired: 1, excerptsBlanked: 0 });

    expect((await rowOf(over)).state).toBe("expired");
    expect((await rowOf(exact)).state).toBe("new");
    expect((await rowOf(under)).state).toBe("new");
  });

  it("changes the state, the excerpt and the date of the item, and nothing else", async () => {
    const id = await put({
      collectedAt: before(61),
      publishedAt: before(62),
      axes: ["components"],
      alsoSeenIn: ["sf/b"],
      addedBy: "alice",
      sourceLabel: "LinkedIn",
      format: "video",
    });
    const was = await rowOf(id);

    await tidyItems(db, NOW);

    expect(await rowOf(id)).toEqual({ ...was, state: "expired", excerpt: "", decidedAt: NOW });
  });

  it("touches no item in another state, however old, and no recent one", async () => {
    // One item of each state on each side of the limit, and far beyond it.
    for (const state of ITEM_STATES) {
      for (const collectedAt of [before(60, -1), before(60, 1), before(85), before(400)]) {
        const decided = state === "discarded" || state === "retained" ? { decidedBy: "alice", decidedAt: before(1) } : {};
        await put({ state, collectedAt, ...decided });
      }
    }
    const was = await everything();

    const tidied = await tidyItems(db, NOW);

    const is = await everything();
    const due = [...was.values()].filter((row) => row.state === "new" && row.collectedAt < before(60));
    const purged = [...was.values()].filter((row) => row.state === "filtered" && row.collectedAt < before(FILTERED_RETENTION_DAYS));
    expect(due).toHaveLength(3);
    expect(purged).toHaveLength(1);
    expect(tidied).toEqual({ filteredDeleted: 1, expired: 3, excerptsBlanked: 0 });
    for (const row of due) was.set(row.id, { ...row, state: "expired", excerpt: "", decidedAt: NOW });
    for (const row of purged) was.delete(row.id);
    expect(is).toEqual(was);
  });

  it("covers every pack and does nothing the second time", async () => {
    await addPack(db, "web", [{ key: "a" }]);
    await db.update(packs).set({ archivedAt: before(1) }).where(eq(packs.id, "web"));
    await put({ collectedAt: before(70) });
    await addItem(db, "web", { sourceKey: "a", collectedAt: before(70) });

    expect((await tidyItems(db, NOW)).expired).toBe(2);
    const was = await everything();
    expect((await tidyItems(db, new Date(NOW.getTime() + DAY))).expired).toBe(0);
    expect(await everything()).toEqual(was);
  });

  it("announces the items that will expire, by the same rule", async () => {
    await put({ collectedAt: before(53) });
    const soon = await put({ collectedAt: before(53, 1) });
    const late = await put({ collectedAt: before(61) });
    await put({ collectedAt: before(58), inboxSince: before(3) });
    await put({ collectedAt: before(58), state: "discarded" });

    const rows = await db.select({ id: items.id }).from(items).where(expiresWithin(NOW, 7)).orderBy(items.id);

    expect(rows.map((row) => row.id)).toEqual([soon, late]);
  });
});

describe("the excerpt of the discarded items", () => {
  const discarded = (decidedAt: Date | null, overrides: Partial<NewItem> = {}) =>
    put({ state: "discarded", decidedBy: "alice", decidedAt, collectedAt: before(400), ...overrides });

  it("is kept for 90 days", () => {
    expect(DISCARDED_EXCERPT_RETENTION_DAYS).toBe(90);
  });

  it("goes by the minute from the discard, whatever the date of the collection", async () => {
    const over = await discarded(before(90, 1));
    const exact = await discarded(before(90));
    const under = await discarded(before(90, -1));

    expect(await tidyItems(db, NOW)).toEqual({ filteredDeleted: 0, expired: 0, excerptsBlanked: 1 });

    expect((await rowOf(over)).excerpt).toBe("");
    expect((await rowOf(exact)).excerpt).toBe("An excerpt");
    expect((await rowOf(under)).excerpt).toBe("An excerpt");
  });

  it("is all that changes: the row stays, with who discarded it, when and why", async () => {
    const id = await discarded(before(91), {
      axes: ["components"],
      alsoSeenIn: ["sf/b"],
      publishedAt: before(401),
      matchedTerms: ["LWC"],
      discardReason: "redundant",
    });
    const was = await rowOf(id);

    await tidyItems(db, NOW);

    expect(await rowOf(id)).toEqual({ ...was, excerpt: "" });
  });

  it("is blanked in no other state, however old the decision", async () => {
    for (const state of ITEM_STATES.filter((state) => state !== "discarded")) {
      await put({ state, collectedAt: before(10), decidedBy: "alice", decidedAt: before(400) });
    }
    const was = await everything();

    expect((await tidyItems(db, NOW)).excerptsBlanked).toBe(0);
    expect(await everything()).toEqual(was);
  });

  it("goes by the last arrival in the inbox when the discard has no date", async () => {
    const old = await discarded(null, { collectedAt: before(90, 1) });
    const recent = await discarded(null, { collectedAt: before(90) });
    const back = await discarded(null, { collectedAt: before(400), inboxSince: before(90) });
    const backLongAgo = await discarded(null, { collectedAt: before(400), inboxSince: before(90, 1) });

    expect((await tidyItems(db, NOW)).excerptsBlanked).toBe(2);

    expect((await rowOf(old)).excerpt).toBe("");
    expect((await rowOf(backLongAgo)).excerpt).toBe("");
    expect((await rowOf(recent)).excerpt).toBe("An excerpt");
    expect((await rowOf(back)).excerpt).toBe("An excerpt");
  });

  it("is written once: the rows already blank are left alone", async () => {
    await discarded(before(91));
    await discarded(before(200), { excerpt: "" });
    const versions = async () =>
      ((await db.execute(sql`select id, xmin::text, ctid::text from items order by id`)) as unknown as { rows: unknown[] }).rows;

    expect((await tidyItems(db, NOW)).excerptsBlanked).toBe(1);
    const was = await versions();
    expect((await tidyItems(db, new Date(NOW.getTime() + DAY))).excerptsBlanked).toBe(0);
    expect(await versions()).toEqual(was);
  });

  it("goes even when an article cites the item, whose sheet and citation stay", async () => {
    // Kept, cited, put back in the inbox, then discarded.
    const id = await discarded(before(91));
    await db.insert(itemSheets).values({
      itemId: id,
      summary: "What we made of it",
      summaryLang: "en",
      authorIdentity: true,
      intention: true,
      freshness: true,
      evidence: true,
      crossChecked: true,
      relevance: true,
      impact: "low",
      impactNote: "A note",
      axis: "components",
    });
    const [article] = await db
      .insert(articles)
      .values({ packId: "sf", slug: "an-article", lang: "en", title: "An article", body: "Text", authorId: "alice" })
      .returning({ id: articles.id });
    await db.insert(articleItems).values({ articleId: article.id, itemId: id, position: 0 });
    const work = async () => [await db.select().from(itemSheets), await db.select().from(articleItems)];
    const was = await work();

    expect((await tidyItems(db, NOW)).excerptsBlanked).toBe(1);

    expect((await rowOf(id)).excerpt).toBe("");
    expect(await work()).toEqual(was);
  });
});

describe("an item put back in the inbox", () => {
  // The database dates the return a little after `NOW`: a run "tomorrow" is after it.
  const tomorrow = new Date(NOW.getTime() + DAY);

  it("waits 60 days again after the undo of a discard, alone or in a batch", async () => {
    const alone = await put({ collectedAt: before(75) });
    const first = await put({ collectedAt: before(60, -1) });
    const second = await put({ collectedAt: before(75) });
    const undo = async () => {
      const last = await lastDiscard(db, { packId: "sf", userId: "alice", since: before(1) });
      return undoDiscard(db, last!.id, "alice");
    };

    await discardItem(db, alone, "alice");
    expect(await undo()).toBe(1);
    await discardItems(db, [first, second], { packId: "sf", userId: "alice" });
    expect(await undo()).toBe(2);

    expect((await tidyItems(db, tomorrow)).expired).toBe(0);
    for (const id of [alone, first, second]) {
      expect(await rowOf(id)).toMatchObject({ state: "new", excerpt: "An excerpt", decidedAt: null });
    }
    // The statistics go by the date of the collection: it did not move.
    expect((await rowOf(alone)).collectedAt).toEqual(before(75));
    expect((await tidyItems(db, new Date(NOW.getTime() + 61 * DAY))).expired).toBe(3);
  });

  it("waits 60 days again when a kept item is put back months later", async () => {
    const id = await put({ collectedAt: before(200), state: "retained", decidedBy: "alice", decidedAt: before(190) });
    await returnToInbox(db, id);

    expect((await tidyItems(db, tomorrow)).expired).toBe(0);
    expect(await rowOf(id)).toMatchObject({ state: "new", excerpt: "An excerpt" });
  });

  it("goes by the minute from the return too", async () => {
    const over = await put({ collectedAt: before(200), inboxSince: before(60, 1) });
    const exact = await put({ collectedAt: before(200), inboxSince: before(60) });

    await tidyItems(db, NOW);

    expect((await rowOf(over)).state).toBe("expired");
    expect((await rowOf(exact)).state).toBe("new");
  });
});

describe("the new terms of a pack (packs:refilter)", () => {
  const pack = makePack("sf", [makeSource("a", { filter: "terms" })]);

  it("give an old item they let in 60 days in the inbox", async () => {
    const id = await put({ state: "filtered", title: "LWC news", collectedAt: before(80) });
    await runRefilter(db, pack, true);
    expect((await rowOf(id)).state).toBe("new");

    expect((await tidyItems(db, new Date(NOW.getTime() + DAY))).expired).toBe(0);
  });

  it("leave an expired item alone", async () => {
    await put({ state: "expired", title: "LWC news", excerpt: "", decidedAt: before(1) });
    const was = await everything();

    const plan = await runRefilter(db, pack, true);

    expect(plan.examined).toBe(0);
    expect(await everything()).toEqual(was);
  });
});

describe("a collection", () => {
  const pack = makePack("sf", [makeSource("a"), makeSource("b")]);
  const url = "https://ex.com/post";
  const entry: RawEntry = { url, title: "LWC, a new title", excerpt: "A new excerpt", publishedAt: null };

  async function collect(from: "a" | "b" | null) {
    await syncPacks(db, [pack], NOW);
    const rss: Connector = async (source) => ({ entries: source.id === from ? [entry] : [], dropped: 0 });
    return runCollect(db, [pack], { connectors: { rss }, fetch, now: () => NOW });
  }

  it("ends by expiring the old unsorted items, and says how many", async () => {
    const id = await put({ collectedAt: before(61) });

    const report = await collect(null);

    expect(report.tidied).toEqual({ filteredDeleted: 0, expired: 1, excerptsBlanked: 0 });
    expect((await rowOf(id)).state).toBe("expired");
  });

  it.each(["a", "b"] as const)("does not bring back an expired link that source %s gives again", async (from) => {
    const canonical = canonicalUrl(url)!;
    const id = await put({ url: canonical, urlHash: urlHash(canonical), state: "expired", excerpt: "", collectedAt: before(70), decidedAt: before(9) });
    const was = await rowOf(id);

    const report = await collect(from);

    // Another source giving it is a duplicate, as for any stored link; the excerpt it brings is not stored.
    expect(await rowOf(id)).toEqual({ ...was, alsoSeenIn: from === "b" ? ["sf/b"] : [] });
    expect(report.sources.map((source) => source.inserted)).toEqual([0, 0]);
    expect(await db.select().from(items)).toHaveLength(1);
    expect((await listInbox(db, { packId: "sf", page: 1 })).total).toBe(0);
  });

  it("still expires the items of a source taken out of the pack", async () => {
    await db.update(sources).set({ removedAt: before(30) }).where(eq(sources.id, "sf/b"));
    await put({ sourceKey: "b", collectedAt: before(61) });

    expect((await tidyItems(db, NOW)).expired).toBe(1);
  });
});

describe("the states", () => {
  it("are all accepted by the database", async () => {
    for (const state of ITEM_STATES) await put({ state });
    const { rows } = (await db.execute(sql`select distinct state from items`)) as unknown as { rows: { state: string }[] };
    expect(rows.map((row) => row.state).sort()).toEqual([...ITEM_STATES].sort());
  });
});
