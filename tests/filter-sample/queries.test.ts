import { asc, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runRefilter } from "@/collect/refilter";
import { runRehash } from "@/collect/rehash";
import { storeItems } from "@/collect/run";
import { tidyItems, UNSORTED_RETENTION_DAYS } from "@/collect/tidy";
import type { Db } from "@/db/client";
import { filterSamples, itemReads, items, type NewItem } from "@/db/schema";
import { rescueCommand } from "@/filter-sample/commands";
import { countMissesBySource, getFilterSample, rescueItem, SAMPLE_SIZE } from "@/filter-sample/queries";
import { discardItem, lastDiscard, listInbox, undoDiscard } from "@/inbox/queries";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack, addUser } from "../helpers/inbox";
import { makePack, makeSource } from "../helpers/packs";

const PACK = "sf";
const DAY_MS = 24 * 60 * 60 * 1000;
// A Wednesday: the week starts on Monday 7 December, in Paris.
const NOW = new Date("2026-12-09T12:00:00Z");
const daysBefore = (days: number, from = NOW) => new Date(from.getTime() - days * DAY_MS);

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  await addPack(db, PACK, [{ key: "a" }, { key: "b" }]);
  await addPack(db, "other", [{ key: "a" }]);
  await addUser(db, "ada");
  await addUser(db, "bob");
});

afterEach(async () => {
  await closeTestDb(db);
});

async function setAside(count = 1, overrides: Partial<NewItem> & { sourceKey?: string } = {}): Promise<number[]> {
  const ids: number[] = [];
  for (let index = 0; index < count; index += 1) {
    ids.push(await addItem(db, PACK, { sourceKey: "a", state: "filtered", matchedTerms: [], collectedAt: daysBefore(2), ...overrides }));
  }
  return ids;
}

const drawn = async (now = NOW, packId = PACK) => (await getFilterSample(db, packId, now)).items.map((item) => item.id);
const stateOf = async (id: number) => (await db.select().from(items).where(eq(items.id, id)))[0];
const sampleRows = () => db.select().from(filterSamples).orderBy(asc(filterSamples.id));

/** An item set aside, drawn in the sample, then rescued by Ada. */
async function rescued(overrides: Partial<NewItem> & { sourceKey?: string } = {}): Promise<number> {
  const [id] = await setAside(1, overrides);
  await getFilterSample(db, PACK, NOW);
  expect(await rescueItem(db, id, "ada")).toBe(true);
  return id;
}

describe("getFilterSample", () => {
  it("draws 20 of the items of the pack set aside in the last 7 days", async () => {
    const candidates = await setAside(SAMPLE_SIZE + 5);
    await setAside(3, { collectedAt: new Date(daysBefore(7).getTime() - 1000) });
    for (const state of ["new", "discarded", "retained", "expired"] as const) await setAside(1, { state });
    await addItem(db, "other", { sourceKey: "a", state: "filtered", collectedAt: daysBefore(1) });

    const sample = await getFilterSample(db, PACK, NOW);

    expect(sample.items).toHaveLength(20);
    expect(new Set(sample.items.map((item) => item.id)).size).toBe(20);
    expect(sample.items.every((item) => candidates.includes(item.id))).toBe(true);
    expect(sample.drawnAt).toEqual(NOW);
  });

  it("takes the item set aside exactly 7 days ago, and all of them when there are fewer than 20", async () => {
    const ids = [...(await setAside(2)), ...(await setAside(1, { collectedAt: daysBefore(7) }))];
    expect((await drawn()).sort()).toEqual(ids.sort());
  });

  it("does not always draw the same items", async () => {
    await setAside(200);
    const first = new Set(await drawn());
    await db.delete(filterSamples);
    expect((await drawn()).every((id) => first.has(id))).toBe(false);
  });

  it("stays the same for the whole week in Paris, in the same order, whatever comes in meanwhile", async () => {
    await setAside(30);
    const first = await drawn();
    await setAside(30, { collectedAt: daysBefore(-1) });

    expect(await drawn()).toEqual(first);
    // Sunday 13 December, 23:59 in Paris.
    expect(await drawn(new Date("2026-12-13T22:59:00Z"))).toEqual(first);
    expect(await sampleRows()).toHaveLength(20);
  });

  it("draws once when two members open the page at the same time", async () => {
    await setAside(60);
    const [one, two] = await Promise.all([drawn(), drawn()]);
    expect(one).toEqual(two);
    expect(await sampleRows()).toHaveLength(20);
  });

  it("draws a new sample on Monday, without the items already drawn", async () => {
    await setAside(25, { collectedAt: new Date("2026-12-12T12:00:00Z") });
    const first = await drawn(new Date("2026-12-13T12:00:00Z"));
    // Monday 14 December, midnight in Paris.
    const second = await drawn(new Date("2026-12-13T23:00:00Z"));

    expect(second).toHaveLength(5);
    expect(second.some((id) => first.includes(id))).toBe(false);
  });

  it("writes nothing when nothing was set aside, and draws once there is something", async () => {
    expect(await getFilterSample(db, PACK, NOW)).toEqual({ drawnAt: null, items: [] });
    const ids = await setAside(1);
    expect(await drawn()).toEqual(ids);
  });

  it("keeps in the sample an item rescued, and one let in since, and says so", async () => {
    const [saved, letIn, left] = await setAside(3);
    const order = await drawn();
    await rescueItem(db, saved, "ada");
    await db.update(items).set({ state: "new" }).where(eq(items.id, letIn));

    const sample = await getFilterSample(db, PACK, NOW);

    expect(sample.items.map((item) => item.id)).toEqual(order);
    const byId = new Map(sample.items.map((item) => [item.id, item]));
    expect(byId.get(saved)).toMatchObject({ status: "rescued", rescuedBy: "Member ada", rescuedAt: expect.any(Date) });
    expect(byId.get(letIn)).toMatchObject({ status: "letIn", rescuedBy: null, rescuedAt: null });
    expect(byId.get(left)).toMatchObject({ status: "setAside", rescuedAt: null });
  });
});

describe("rescueItem", () => {
  it("moves the item to the inbox, unread by everyone, with its full time to be sorted", async () => {
    const [id] = await setAside(1, { collectedAt: daysBefore(6) });
    await getFilterSample(db, PACK, NOW);
    await db.insert(itemReads).values({ itemId: id, userId: "bob" });
    const before = await stateOf(id);

    expect(await rescueItem(db, id, "ada")).toBe(true);

    const after = await stateOf(id);
    expect(after).toEqual({ ...before, state: "new", inboxSince: expect.any(Date) });
    expect((await listInbox(db, { packId: PACK, page: 1, readerId: "bob" })).items).toMatchObject([{ id, read: false }]);
    expect(await sampleRows()).toMatchObject([{ itemId: id, sourceId: `${PACK}/a`, rescuedBy: "ada", rescuedAt: after.inboxSince }]);
  });

  it("counts once, for the first member who did it", async () => {
    const id = await rescued();
    const [before] = await sampleRows();
    expect(await rescueItem(db, id, "bob")).toBe(false);
    expect(await sampleRows()).toEqual([before]);
  });

  it("refuses an item that is not in a sample, one let in since, and an unknown one", async () => {
    const [letIn] = await setAside(1);
    await getFilterSample(db, PACK, NOW);
    await db.update(items).set({ state: "new" }).where(eq(items.id, letIn));
    const [outside] = await setAside(1);

    for (const id of [letIn, outside, 999_999]) expect(await rescueItem(db, id, "ada")).toBe(false);

    expect((await stateOf(outside)).state).toBe("filtered");
    expect(await sampleRows()).toMatchObject([{ rescuedAt: null }]);
  });

  it("still takes an item of last week's sample, from a page left open", async () => {
    const [id] = await setAside(1);
    await getFilterSample(db, PACK, NOW);
    await getFilterSample(db, PACK, daysBefore(-7));
    expect(await rescueItem(db, id, "ada")).toBe(true);
  });
});

describe("rescueCommand", () => {
  const as = (id: string | null) => ({ db, getUser: async () => (id ? { id, email: "", name: id, handle: id } : null) });

  it("needs a session, then a valid item", async () => {
    const [id] = await setAside(1);
    await getFilterSample(db, PACK, NOW);
    expect(await rescueCommand(as(null), { item: String(id) })).toEqual({ status: "forbidden" });
    expect(await rescueCommand(as("ada"), { item: "1; drop" })).toEqual({ status: "invalid" });
    expect((await stateOf(id)).state).toBe("filtered");
    expect(await rescueCommand(as("ada"), { item: String(id) })).toEqual({ status: "done", itemId: id });
    expect(await rescueCommand(as("ada"), { item: String(id) })).toEqual({ status: "unchanged", itemId: id });
  });
});

describe("a rescued item afterwards", () => {
  const pack = () => makePack(PACK, [makeSource("a"), makeSource("b")], ["lwc"]);

  it("is not set aside again by the terms, even after a discard was undone", async () => {
    const id = await rescued({ title: "Nothing the pack knows" });
    const [never] = await setAside(1, { state: "new", title: "Nothing either" });

    expect((await runRefilter(db, pack(), true)).setAside.map((change) => change.id)).toEqual([never]);
    expect((await stateOf(id)).state).toBe("new");

    await discardItem(db, id, "ada");
    const last = await lastDiscard(db, { packId: PACK, userId: "ada", since: new Date(0) });
    await undoDiscard(db, last!.id, "ada");
    await runRefilter(db, pack(), true);
    expect((await stateOf(id)).state).toBe("new");
  });

  it("is left alone by a source that gives the link again", async () => {
    const id = await rescued();
    const before = await stateOf(id);
    const again = (sourceKey: string, state: "filtered" | "new"): NewItem => ({
      packId: PACK,
      sourceId: `${PACK}/${sourceKey}`,
      url: before.url,
      urlHash: before.urlHash,
      title: "Another title",
      excerpt: "",
      lang: "en",
      state,
    });

    await storeItems(db, [again("a", "filtered")]);
    expect(await stateOf(id)).toEqual(before);
    await storeItems(db, [again("b", "new")]);
    expect(await stateOf(id)).toEqual({ ...before, alsoSeenIn: [`${PACK}/b`] });
  });

  it("expires 60 days after the rescue, not after its collection", async () => {
    const id = await rescued({ collectedAt: daysBefore(6) });
    const since = (await stateOf(id)).inboxSince!;

    await tidyItems(db, daysBefore(-UNSORTED_RETENTION_DAYS, since));
    expect((await stateOf(id)).state).toBe("new");
    await tidyItems(db, new Date(daysBefore(-UNSORTED_RETENTION_DAYS, since).getTime() + 1000));
    expect((await stateOf(id)).state).toBe("expired");
  });

  it("keeps its rescue when its link is merged into an older item", async () => {
    const [older] = await setAside(1, { state: "new", url: "https://ex.com/a", urlHash: "old-1", title: "No term" });
    const id = await rescued({ url: "https://www.ex.com/a", urlHash: "old-2", sourceKey: "b" });

    await runRehash(db, true);

    expect(await stateOf(id)).toBeUndefined();
    expect(await sampleRows()).toMatchObject([{ itemId: older, sourceId: `${PACK}/b`, rescuedBy: "ada" }]);
    expect((await runRefilter(db, pack(), true)).setAside).toEqual([]);
  });

  it("keeps the rescue rather than the plain draw when both items of a link were drawn", async () => {
    const [older] = await setAside(1, { url: "https://ex.com/a", urlHash: "old-1" });
    const id = await rescued({ url: "https://www.ex.com/a", urlHash: "old-2" });
    await db.update(items).set({ state: "new" }).where(eq(items.id, older));

    await runRehash(db, true);

    expect(await stateOf(id)).toBeUndefined();
    const rows = await sampleRows();
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.itemId === older)).toMatchObject({ rescuedBy: "ada" });
    expect(rows.find((row) => row.itemId === null)).toMatchObject({ rescuedAt: null });
  });
});

describe("countMissesBySource", () => {
  it("counts the rescues of the period per source, whatever became of the items", async () => {
    const ids = await setAside(5);
    await setAside(1, { sourceKey: "b" });
    await getFilterSample(db, PACK, NOW);
    for (const id of ids) await rescueItem(db, id, "ada");
    const outcomes = ["retained", "discarded", "expired", "new"] as const;
    for (const [index, state] of outcomes.entries()) await db.update(items).set({ state }).where(eq(items.id, ids[index]));
    await db.delete(items).where(eq(items.id, ids[4]));

    expect(await countMissesBySource(db, PACK, new Date(Date.now() - DAY_MS))).toEqual(new Map([[`${PACK}/a`, 5]]));
    expect(await countMissesBySource(db, "other", new Date(0))).toEqual(new Map());
  });

  it("goes by the date of the rescue, the first moment of the period included", async () => {
    await rescued();
    const at = new Date("2026-11-10T00:00:00Z");
    await db.update(filterSamples).set({ rescuedAt: at });
    expect((await countMissesBySource(db, PACK, at)).get(`${PACK}/a`)).toBe(1);
    expect((await countMissesBySource(db, PACK, new Date(at.getTime() + 1))).size).toBe(0);
    // A period with an end stops just before it.
    expect((await countMissesBySource(db, PACK, new Date(0), new Date(at.getTime() + 1))).size).toBe(1);
    expect((await countMissesBySource(db, PACK, new Date(0), at)).size).toBe(0);
  });

  it("does not move when the items left aside are purged after 90 days, nor when the member leaves", async () => {
    const [saved] = await setAside(2);
    await getFilterSample(db, PACK, NOW);
    await rescueItem(db, saved, "ada");

    const tidied = await tidyItems(db, daysBefore(-100));
    await db.execute("delete from \"user\" where id = 'ada'");

    expect(tidied.filteredDeleted).toBe(1);
    expect((await sampleRows()).map((row) => [row.itemId, row.rescuedBy])).toEqual(
      expect.arrayContaining([[saved, null], [null, null]]),
    );
    expect((await countMissesBySource(db, PACK, new Date(0))).get(`${PACK}/a`)).toBe(1);
  });
});
