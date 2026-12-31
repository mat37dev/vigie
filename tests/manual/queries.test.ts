import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { canonicalUrl, sha256, urlHash } from "@/collect/normalize";
import { user } from "@/db/auth-schema";
import type { Db } from "@/db/client";
import { itemReads, items, itemSheets, packs, sourceStats, sources, type ItemState } from "@/db/schema";
import { listInbox, listSourceHealth } from "@/inbox/queries";
import type { ManualInput } from "@/manual/input";
import { addManualItem, manualSourceId } from "@/manual/queries";
import { listRetained } from "@/retained/queries";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack, addUser } from "../helpers/inbox";

const NOW = new Date("2026-12-08T12:00:00Z");
const LATER = new Date("2026-12-09T08:00:00Z");

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  await addPack(db, "sf");
  await addPack(db, "web");
  await addUser(db, "alice");
  await addUser(db, "bruno");
});

afterEach(async () => {
  await closeTestDb(db);
});

function input(overrides: Partial<ManualInput> = {}): ManualInput {
  return {
    url: "https://www.linkedin.com/posts/someone_activity-1?utm_source=share&utm_medium=web",
    title: "Building a component in LWC",
    sourceLabel: "LinkedIn",
    lang: "fr",
    pack: "sf",
    axis: null,
    ...overrides,
  };
}

function add(overrides: Partial<ManualInput> = {}, userId = "alice", now = NOW) {
  return addManualItem(db, input(overrides), { userId, now });
}

async function itemRow(id: number) {
  const [row] = await db.select().from(items).where(eq(items.id, id));
  return row;
}

async function stats(sourceId: string) {
  return db.select().from(sourceStats).where(eq(sourceStats.sourceId, sourceId)).orderBy(sourceStats.day);
}

/** An item of the pack's feed with the same canonical address as `input()`, in the given state. */
async function stored(state: ItemState, pack = "sf"): Promise<number> {
  const url = canonicalUrl(input().url)!;
  return addItem(db, pack, { url, urlHash: urlHash(url), state, title: "From the feed", excerpt: "Feed excerpt" });
}

describe("addManualItem", () => {
  it("creates the pack's manual source on first use", async () => {
    expect(await db.select().from(sources).where(eq(sources.id, "sf/manual"))).toEqual([]);
    await add();

    const [source] = await db.select().from(sources).where(eq(sources.id, "sf/manual"));
    expect(source).toMatchObject({
      id: "sf/manual",
      packId: "sf",
      key: "manual",
      name: "Manual",
      url: "",
      type: "manual",
      lang: "fr",
      category: "search",
      method: "pull",
      owner: "",
      filter: "all",
      firstSeenAt: NOW,
      removedAt: null,
      lastRunAt: null,
    });
    expect(manualSourceId("sf")).toBe("sf/manual");
  });

  it("creates the manual source once, keeping the language of the first item", async () => {
    await add();
    await add({ url: "https://example.com/second", lang: "en" });

    const rows = await db.select().from(sources).where(eq(sources.type, "manual"));
    expect(rows).toHaveLength(1);
    expect(rows[0].lang).toBe("fr");
  });

  it("stores the item as new, with the canonical address, the source name typed and who added it", async () => {
    const result = await add();
    expect(result.status).toBe("added");
    if (result.status !== "added") return;

    const canonical = "https://www.linkedin.com/posts/someone_activity-1";
    expect(await itemRow(result.itemId)).toMatchObject({
      packId: "sf",
      sourceId: "sf/manual",
      url: canonical,
      urlHash: urlHash(canonical),
      title: "Building a component in LWC",
      excerpt: "",
      lang: "fr",
      publishedAt: null,
      collectedAt: NOW,
      state: "new",
      sourceLabel: "LinkedIn",
      addedBy: "alice",
      decidedBy: null,
      matchedTerms: null,
    });
  });

  it("adds an item whose title holds an excluded term: a member chose it", async () => {
    const [pack] = await db.select().from(packs).where(eq(packs.id, "sf"));
    await db.update(packs).set({ config: { ...pack.config, exclude: ["LWC"] } }).where(eq(packs.id, "sf"));

    const result = await add();

    expect(result.status === "added" && (await itemRow(result.itemId)).state).toBe("new");
  });

  it("gives the item the format its link tells", async () => {
    const video = await add({ url: "https://www.youtube.com/watch?v=abc", title: "A talk" });
    const post = await add({ url: "https://example.com/a-post", title: "A post" });
    if (video.status !== "added" || post.status !== "added") throw new Error("not added");

    expect((await itemRow(video.itemId)).format).toBe("video");
    expect((await itemRow(post.itemId)).format).toBe("article");
  });

  it("gives the item the axis chosen", async () => {
    const result = await add({ axis: "components", title: "Nothing about it" });
    expect(result.status === "added" && (await itemRow(result.itemId)).axes).toEqual(["components"]);
  });

  it("without a choice, gives the axes the pack keywords find in the title", async () => {
    const matching = await add();
    expect(matching.status === "added" && (await itemRow(matching.itemId)).axes).toEqual(["components"]);
    const plain = await add({ url: "https://example.com/plain", title: "A release note" });
    expect(plain.status === "added" && (await itemRow(plain.itemId)).axes).toEqual([]);
  });

  it("counts the item as new in the day's statistics of the manual source", async () => {
    await add();
    await add({ url: "https://example.com/second" });
    await add({ url: "https://example.com/third" }, "alice", LATER);

    expect(
      (await stats("sf/manual")).map(({ day, newCount, filteredCount, duplicateCount }) => ({
        day,
        newCount,
        filteredCount,
        duplicateCount,
      })),
    ).toEqual([
      { day: "2026-12-08", newCount: 2, filteredCount: 0, duplicateCount: 0 },
      { day: "2026-12-09", newCount: 1, filteredCount: 0, duplicateCount: 0 },
    ]);
  });

  it.each(["new", "retained", "discarded"] as const)(
    "refuses an address already stored in the pack as %s, and writes nothing",
    async (state) => {
      const existing = await stored(state);
      const before = await itemRow(existing);

      // Another way of writing the same address: tracking parameters, fragment and trailing slash are dropped.
      const result = await add({ url: "https://www.linkedin.com/posts/someone_activity-1/?fbclid=abc#comments" });

      expect(result).toEqual({ status: "duplicate", itemId: existing, state });
      expect(await itemRow(existing)).toEqual(before);
      expect(await db.select().from(items)).toHaveLength(1);
      expect(await stats("sf/manual")).toEqual([]);
    },
  );

  it("brings an address stored as filtered into the inbox, like a passing copy from a feed", async () => {
    const existing = await stored("filtered");
    await db.update(items).set({ matchedTerms: ["lwc"] }).where(eq(items.id, existing));
    const result = await add({ sourceLabel: "Newsletter" }, "bruno");

    expect(result).toEqual({ status: "promoted", itemId: existing });
    expect(await itemRow(existing)).toMatchObject({
      state: "new",
      sourceId: "sf/manual",
      title: "Building a component in LWC",
      excerpt: "",
      lang: "fr",
      collectedAt: NOW,
      axes: ["components"],
      sourceLabel: "Newsletter",
      addedBy: "bruno",
      // The member let it in, not the terms.
      matchedTerms: null,
    });
    expect((await stats("sf/manual")).map((row) => row.newCount)).toEqual([1]);
  });

  it("brings an expired address back on top of the inbox, unread", async () => {
    const existing = await stored("expired");
    await db.update(items).set({ excerpt: "", publishedAt: new Date("2026-09-01T00:00:00Z"), decidedAt: NOW }).where(eq(items.id, existing));
    await db.insert(itemReads).values([{ itemId: existing, userId: "alice" }, { itemId: existing, userId: "bruno" }]);
    const newer = await addItem(db, "sf", { collectedAt: NOW });
    await db.insert(itemReads).values({ itemId: newer, userId: "alice" });

    const result = await add({}, "alice", LATER);

    expect(result).toEqual({ status: "revived", itemId: existing });
    expect(await itemRow(existing)).toMatchObject({
      state: "new",
      sourceId: "sf/manual",
      alsoSeenIn: ["sf/feed"],
      collectedAt: LATER,
      publishedAt: null,
      addedBy: "alice",
      decidedBy: null,
      decidedAt: null,
    });
    const inbox = await listInbox(db, { packId: "sf", page: 1, readerId: "alice" });
    expect(inbox.items.map((item) => [item.id, item.read])).toEqual([[existing, false], [newer, true]]);
    expect((await stats("sf/manual")).map((row) => row.newCount)).toEqual([1]);
    // Once back, it is an unsorted item like any other: adding it again is refused.
    expect(await add({}, "bruno", LATER)).toEqual({ status: "duplicate", itemId: existing, state: "new" });
  });

  it("adds the same address to another pack", async () => {
    await stored("new", "web");
    const result = await add();
    expect(result.status).toBe("added");
    expect(await db.select().from(items).where(eq(items.urlHash, urlHash(canonicalUrl(input().url)!)))).toHaveLength(2);
  });

  it("reports a pack that does not exist", async () => {
    expect(await add({ pack: "gone" })).toEqual({ status: "unknown_pack" });
    expect(await db.select().from(items)).toEqual([]);
  });

  it("keeps the item when the member's account is deleted", async () => {
    const result = await add();
    await db.delete(user).where(eq(user.id, "alice"));
    expect(result.status === "added" && (await itemRow(result.itemId))).toMatchObject({ addedBy: null, state: "new" });
  });
});

describe("an item added by hand", () => {
  it("shows the source name typed in the inbox, the newest first", async () => {
    const feedItem = await addItem(db, "sf", { publishedAt: new Date("2026-12-07T10:00:00Z") });
    const result = await add();
    if (result.status !== "added") throw new Error("not added");

    const { items: listed } = await listInbox(db, { packId: "sf", page: 1 });
    expect(listed.map((item) => [item.id, item.sourceName])).toEqual([
      [result.itemId, "LinkedIn"],
      [feedItem, "Source feed"],
    ]);
  });

  it("belongs to no member's sources", async () => {
    await add();
    const { items: mine } = await listInbox(db, { packId: "sf", page: 1, ownerHandle: "alice" });
    expect(mine).toEqual([]);
  });

  it("is counted on the manual source in source health, which has no owner", async () => {
    await add();
    const health = await listSourceHealth(db, "sf", NOW);
    expect(health.find((source) => source.id === "sf/manual")).toMatchObject({
      name: "Manual",
      owner: "",
      newCount: 1,
      removed: false,
      manual: true,
      lastRunAt: null,
    });
    expect(health.find((source) => source.id === "sf/feed")?.manual).toBe(false);
    // After the feeds, though its stored name sorts before theirs.
    await db.insert(sources).values({
      id: "sf/zz",
      packId: "sf",
      key: "zz",
      name: "Zeta",
      url: "https://z.example.com/",
      type: "rss",
      lang: "en",
      category: "press",
      method: "pull",
      owner: "octocat",
      filter: "terms",
    });
    expect((await listSourceHealth(db, "sf", NOW)).map((source) => source.id)).toEqual(["sf/feed", "sf/zz", "sf/manual"]);
  });

  it("shows the source name typed among the retained items, and is filtered by its own language", async () => {
    await add({ lang: "fr" });
    await add({ url: "https://example.com/english", lang: "en", sourceLabel: "Medium" });
    const added = await db.select({ id: items.id }).from(items).where(eq(items.sourceId, "sf/manual"));
    for (const { id } of added) {
      await db.update(items).set({ state: "retained", decidedBy: "alice", decidedAt: NOW }).where(eq(items.id, id));
      await db.insert(itemSheets).values({
        itemId: id,
        summary: "S",
        summaryLang: "en",
        authorIdentity: true,
        intention: true,
        freshness: true,
        evidence: true,
        crossChecked: true,
        relevance: true,
        impact: "low",
        impactNote: "N",
        axis: "components",
        authorId: "alice",
      });
    }

    const french = await listRetained(db, { packId: "sf", page: 1, lang: "fr" });
    expect(french.items.map((item) => [item.sourceName, item.sourceLang])).toEqual([["LinkedIn", "fr"]]);
    const english = await listRetained(db, { packId: "sf", page: 1, lang: "en" });
    expect(english.items.map((item) => [item.sourceName, item.sourceLang])).toEqual([["Medium", "en"]]);
  });

  it("refuses another form of a link of the pack, stored under its current hash or a former one", async () => {
    const url = "https://www.example.com/known?trk=1";
    const id = await addItem(db, "sf", { url, urlHash: sha256(url), state: "discarded" });
    for (const form of [url, "http://example.com/known", "https://example.com/known?_hsenc=2"]) {
      expect(await add({ url: form })).toEqual({ status: "duplicate", itemId: id, state: "discarded" });
    }
    expect((await itemRow(id)).url).toBe(url);
  });

  it("revives an expired item stored under a former hash", async () => {
    const url = "https://www.example.com/late";
    const id = await addItem(db, "sf", { url, urlHash: sha256(url), state: "expired", excerpt: "" });
    expect(await add({ url: "http://example.com/late" })).toEqual({ status: "revived", itemId: id });
    expect(await db.select().from(items)).toHaveLength(1);
  });
});
