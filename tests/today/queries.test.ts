import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { collectRuns, digests, itemSheets, type NewItemSheet, packs, sheetReviews, sources, sourceStats } from "@/db/schema";
import { tidyItems } from "@/collect/tidy";
import { countToSort, getToday, memberPackIds } from "@/today/queries";
import type { TodayTask } from "@/today/tasks";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem as addAnyItem, addPack, addUser } from "../helpers/inbox";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
// Tuesday 15 December 2026 and Thursday 17 December 2026, at noon in Paris.
const TUESDAY = new Date(Date.UTC(2026, 11, 15, 11, 0, 0));
const THURSDAY = new Date(Date.UTC(2026, 11, 17, 11, 0, 0));
const ALICE = { id: "alice", handle: "alice" };

let db: Db;

/** Every pack of this file has a `blog` source. */
const addItem = (database: Db, pack: string, overrides: Parameters<typeof addAnyItem>[2] = {}) =>
  addAnyItem(database, pack, { sourceKey: "blog", ...overrides });

beforeEach(async () => {
  db = await createTestDb();
  await addPack(db, "salesforce", [
    { key: "blog", owner: "Alice" },
    { key: "news", owner: "bruno" },
  ]);
  await addPack(db, "design-web", [{ key: "blog", owner: "bruno" }]);
  await addUser(db, "alice");
  await addUser(db, "bruno");
});

afterEach(async () => {
  await closeTestDb(db);
});

const SHEET: Omit<NewItemSheet, "itemId"> = {
  summary: "What changed.",
  summaryLang: "en",
  authorIdentity: true,
  intention: true,
  freshness: true,
  evidence: true,
  crossChecked: true,
  relevance: true,
  impact: "medium",
  impactNote: "It matters.",
  axis: "components",
  tags: [],
  links: [],
  authorId: "alice",
};

async function addKept(pack: string, crossChecked: boolean): Promise<number> {
  const id = await addItem(db, pack, { state: "retained", decidedBy: "alice", decidedAt: new Date(TUESDAY.getTime() - DAY) });
  await db.insert(itemSheets).values({ itemId: id, ...SHEET, crossChecked });
  return id;
}

async function setReadjusted(pack: string, readjusted: string): Promise<void> {
  const [row] = await db.select({ config: packs.config }).from(packs).where(eq(packs.id, pack));
  await db.update(packs).set({ config: { ...row.config, readjusted } }).where(eq(packs.id, pack));
}

const task = (tasks: TodayTask[], kind: TodayTask["kind"], packId?: string) =>
  tasks.find((entry) => entry.kind === kind && entry.packId === packId);

describe("memberPackIds", () => {
  it("gives the packs where the member owns a source, ignoring case", async () => {
    expect(await memberPackIds(db, "alice")).toEqual(["salesforce"]);
    expect(await memberPackIds(db, "Bruno")).toEqual(["design-web", "salesforce"]);
  });

  it("gives every pack still followed to a member who owns no source", async () => {
    await db.update(packs).set({ archivedAt: TUESDAY }).where(eq(packs.id, "design-web"));

    expect(await memberPackIds(db, "carla")).toEqual(["salesforce"]);
  });

  it("leaves out archived packs and removed sources", async () => {
    await db.update(sources).set({ removedAt: TUESDAY }).where(eq(sources.id, "salesforce/blog"));

    expect(await memberPackIds(db, "alice")).toEqual(["design-web", "salesforce"]);
  });
});

describe("countToSort", () => {
  it("counts the new items of the member's packs only", async () => {
    await addItem(db, "salesforce", {});
    await addItem(db, "salesforce", { state: "filtered" });
    await addItem(db, "design-web", {});

    expect(await countToSort(db, "alice")).toBe(1);
    expect(await countToSort(db, "bruno")).toBe(2);
  });
});

describe("getToday", () => {
  it("counts per pack the new items that expire within seven days, by the rule of the expiry itself", async () => {
    const collectedAt = (days: number) => new Date(TUESDAY.getTime() - days * DAY);
    await addItem(db, "salesforce", { collectedAt: collectedAt(53) });
    await addItem(db, "salesforce", { collectedAt: new Date(collectedAt(53).getTime() - 60_000) });
    await addItem(db, "salesforce", { collectedAt: collectedAt(59) });
    // Put back in the inbox yesterday: it has 60 days again.
    await addItem(db, "salesforce", { collectedAt: collectedAt(59), inboxSince: collectedAt(1) });
    await addItem(db, "salesforce", { collectedAt: collectedAt(59), state: "discarded" });
    await addItem(db, "design-web", { collectedAt: collectedAt(1) });

    const { tasks } = await getToday(db, { id: "bruno", handle: "bruno" }, TUESDAY);

    expect(task(tasks, "sort", "salesforce")).toMatchObject({ count: 4, expiring: 2 });
    expect(task(tasks, "sort", "design-web")).toMatchObject({ count: 1, expiring: 0 });
    // What was announced is what goes, seven days later.
    expect((await tidyItems(db, new Date(TUESDAY.getTime() + 7 * DAY))).expired).toBe(2);
  });

  it("no longer counts the expired items, nor takes them for something a member sorted", async () => {
    await addItem(db, "salesforce", { state: "expired", excerpt: "", decidedAt: TUESDAY });

    const today = await getToday(db, ALICE, TUESDAY);

    expect(task(today.tasks, "sort", "salesforce")).toMatchObject({ count: 0, late: 0, expiring: 0, done: true });
    expect(today.rhythm.every((day) => day.count === 0)).toBe(true);
    expect(await countToSort(db, "alice")).toBe(0);
  });

  it("counts the new items of the member's packs, and those waiting for more than four days", async () => {
    await addItem(db, "salesforce", { collectedAt: new Date(TUESDAY.getTime() - HOUR) });
    await addItem(db, "salesforce", { collectedAt: new Date(TUESDAY.getTime() - 5 * DAY) });
    await addItem(db, "salesforce", { state: "filtered" });
    await addItem(db, "design-web", {});

    const today = await getToday(db, ALICE, TUESDAY);

    expect(today.packIds).toEqual(["salesforce"]);
    expect(task(today.tasks, "sort", "salesforce")).toMatchObject({ count: 2, late: 1, when: "today", done: false });
    expect(task(today.tasks, "sort", "design-web")).toBeUndefined();
  });

  it("marks sorting done when nothing is new", async () => {
    const today = await getToday(db, ALICE, TUESDAY);

    expect(task(today.tasks, "sort", "salesforce")).toMatchObject({ count: 0, done: true });
  });

  it("counts the kept items whose sheet is not cross-checked", async () => {
    await addKept("salesforce", false);
    await addKept("salesforce", true);
    await addKept("design-web", false);

    const today = await getToday(db, ALICE, TUESDAY);

    expect(task(today.tasks, "crossCheck", "salesforce")).toMatchObject({ count: 1, done: false });
  });

  it("gives one review task, with the requests others made", async () => {
    const id = await addKept("salesforce", true);
    await db.insert(sheetReviews).values({ itemId: id, requestedBy: "bruno" });

    const today = await getToday(db, ALICE, TUESDAY);

    expect(today.tasks.filter((entry) => entry.kind === "review")).toEqual([
      expect.objectContaining({ kind: "review", count: 1, done: false }),
    ]);
  });

  it("asks for the digest this week, and today from Thursday, until one is published", async () => {
    expect(task((await getToday(db, ALICE, TUESDAY)).tasks, "digest", "salesforce")).toMatchObject({
      when: "week",
      done: false,
    });
    expect(task((await getToday(db, ALICE, THURSDAY)).tasks, "digest", "salesforce")).toMatchObject({
      when: "today",
      done: false,
    });

    await db.insert(digests).values({ packId: "salesforce", week: "2026-12-14", title: "Week", lang: "fr", state: "draft" });
    expect(task((await getToday(db, ALICE, THURSDAY)).tasks, "digest", "salesforce")?.done).toBe(false);

    await db
      .update(digests)
      .set({ state: "published", publishedAt: TUESDAY })
      .where(eq(digests.packId, "salesforce"));
    expect(task((await getToday(db, ALICE, THURSDAY)).tasks, "digest", "salesforce")?.done).toBe(true);
  });

  it("does not count a digest of last week", async () => {
    await db.insert(digests).values({
      packId: "salesforce",
      week: "2026-12-07",
      title: "Week",
      lang: "en",
      state: "published",
      publishedAt: TUESDAY,
    });

    expect(task((await getToday(db, ALICE, THURSDAY)).tasks, "digest", "salesforce")?.done).toBe(false);
  });

  it("shows the readjustment later while it is less than a month old, and today once it is due", async () => {
    expect(task((await getToday(db, ALICE, TUESDAY)).tasks, "readjust", "salesforce")).toBeUndefined();

    await setReadjusted("salesforce", "2026-12-01");
    expect(task((await getToday(db, ALICE, TUESDAY)).tasks, "readjust", "salesforce")).toMatchObject({
      when: "later",
      done: true,
      due: "2027-01-01",
    });

    await setReadjusted("salesforce", "2026-11-15");
    expect(task((await getToday(db, ALICE, TUESDAY)).tasks, "readjust", "salesforce")).toMatchObject({
      when: "today",
      done: false,
    });
  });

  it("counts the member's sorting per day of the current week, in Paris time", async () => {
    // Sunday 23:30 UTC is already Monday in Paris.
    await addItem(db, "salesforce", { state: "discarded", decidedBy: "alice", decidedAt: new Date(Date.UTC(2026, 11, 13, 23, 30)) });
    await addItem(db, "salesforce", { state: "discarded", decidedBy: "alice", decidedAt: new Date(Date.UTC(2026, 11, 15, 9, 0)) });
    await addItem(db, "salesforce", { state: "discarded", decidedBy: "alice", decidedAt: new Date(Date.UTC(2026, 11, 15, 10, 0)) });
    // Someone else's, and last week's.
    await addItem(db, "salesforce", { state: "discarded", decidedBy: "bruno", decidedAt: TUESDAY });
    await addItem(db, "salesforce", { state: "discarded", decidedBy: "alice", decidedAt: new Date(Date.UTC(2026, 11, 13, 12, 0)) });

    const { rhythm } = await getToday(db, ALICE, TUESDAY);

    expect(rhythm).toEqual([
      { day: "2026-12-14", count: 1 },
      { day: "2026-12-15", count: 2 },
      { day: "2026-12-16", count: 0 },
      { day: "2026-12-17", count: 0 },
      { day: "2026-12-18", count: 0 },
      { day: "2026-12-19", count: 0 },
      { day: "2026-12-20", count: 0 },
    ]);
  });

  it("reports the health of the watch: the last collection, failing sources, kept items and published digests", async () => {
    await db.insert(collectRuns).values({ startedAt: new Date(TUESDAY.getTime() - 30 * HOUR), finishedAt: new Date(TUESDAY.getTime() - 30 * HOUR) });
    await db.update(sources).set({ lastStatus: "error" }).where(eq(sources.id, "salesforce/news"));
    await db.update(sources).set({ lastStatus: "error" }).where(eq(sources.id, "design-web/blog"));
    await addKept("salesforce", true);
    await db.insert(digests).values({ packId: "salesforce", week: "2026-12-07", title: "W", lang: "en", state: "published", publishedAt: TUESDAY });

    let today = await getToday(db, ALICE, TUESDAY);
    expect(today.health).toEqual({
      lastCollectionAt: new Date(TUESDAY.getTime() - 30 * HOUR),
      late: true,
      failingSources: 1,
      hiddenEvidence: 0,
      kept: 1,
      publishedDigests: 1,
    });

    await db.insert(collectRuns).values({ startedAt: new Date(TUESDAY.getTime() - HOUR), finishedAt: new Date(TUESDAY.getTime() - HOUR) });
    today = await getToday(db, ALICE, TUESDAY);
    expect(today.health.late).toBe(false);
  });

  it("does not count a source asked to wait among the failing ones, unless it was not read for days", async () => {
    const wait = (lastSuccessAt: Date) =>
      db.update(sources).set({ lastStatus: "postponed", consecutiveFailures: 3, lastSuccessAt }).where(eq(sources.id, "salesforce/news"));
    await wait(new Date(TUESDAY.getTime() - 5 * HOUR));
    expect((await getToday(db, ALICE, TUESDAY)).health.failingSources).toBe(0);
    await wait(new Date(TUESDAY.getTime() - 50 * HOUR));
    expect((await getToday(db, ALICE, TUESDAY)).health.failingSources).toBe(1);
  });

  describe("the sources to look at", () => {
    const read = { firstSeenAt: new Date(TUESDAY.getTime() - 90 * DAY), lastRunAt: TUESDAY, lastSuccessAt: TUESDAY, lastStatus: "ok" } as const;
    const down = { ...read, lastSuccessAt: new Date(TUESDAY.getTime() - 3 * DAY), lastStatus: "error", consecutiveFailures: 6 } as const;
    const set = (id: string, fields: Partial<typeof sources.$inferInsert>) => db.update(sources).set(fields).where(eq(sources.id, id));
    const sourceTask = async (member = ALICE) => (await getToday(db, member, TUESDAY)).tasks.filter((entry) => entry.kind === "sources");

    it("gives no task when every source is fine, or only failed today", async () => {
      await set("salesforce/news", { ...down, lastSuccessAt: new Date(TUESDAY.getTime() - DAY) });
      expect(await sourceTask()).toEqual([]);
    });

    it("gives one task of the week for every source down or silent, in all the member's packs", async () => {
      await set("salesforce/blog", down);
      await set("salesforce/news", { ...read, showcase: true });
      await set("design-web/blog", down);

      expect(await sourceTask()).toEqual([{ kind: "sources", count: 2, down: 1, silent: 1, when: "week", done: false }]);
      expect(await sourceTask({ id: "bruno", handle: "bruno" })).toMatchObject([{ count: 3, down: 2, silent: 1 }]);
    });

    it("mentions a silent source only when it feeds the official feed", async () => {
      await set("salesforce/news", { ...read, showcase: false });
      expect(await sourceTask()).toEqual([]);

      await set("salesforce/news", { showcase: true });
      expect(await sourceTask()).toMatchObject([{ count: 1, down: 0, silent: 1 }]);

      await db.insert(sourceStats).values({ sourceId: "salesforce/news", day: "2026-12-14", filteredCount: 2 });
      expect(await sourceTask()).toEqual([]);
    });

    it("leaves out a removed source", async () => {
      await set("salesforce/news", { ...down, removedAt: TUESDAY });
      expect(await sourceTask()).toEqual([]);
    });
  });

  it("covers every pack for a member who owns no source", async () => {
    await addUser(db, "carla");

    const today = await getToday(db, { id: "carla", handle: "carla" }, TUESDAY);

    expect(today.packIds).toEqual(["design-web", "salesforce"]);
    expect(today.tasks.filter((entry) => entry.kind === "sort").map((entry) => entry.packId)).toEqual([
      "design-web",
      "salesforce",
    ]);
  });
});

describe("hidden evidence of the decisions", () => {
  it("counts what the decisions of the member's packs cite and visitors cannot see", async () => {
    const kept = await addKept("salesforce", true);
    const [pack] = await db.select().from(packs).where(eq(packs.id, "salesforce"));
    const decision = {
      status: "draft" as const,
      date: "2026-12-15",
      text: { fr: "Oui", en: "Yes" },
      evidence: [`/fr/items/${kept}`, "/fr/items/999999"],
    };
    expect((await getToday(db, ALICE, TUESDAY)).health.hiddenEvidence).toBe(0);
    await db.update(packs).set({ config: { ...pack.config, decision } }).where(eq(packs.id, "salesforce"));

    expect((await getToday(db, ALICE, TUESDAY)).health.hiddenEvidence).toBe(1);
  });
});
