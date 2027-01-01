import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createArticle, saveArticle } from "@/articles/queries";
import { tidyItems } from "@/collect/tidy";
import { user } from "@/db/auth-schema";
import type { Db } from "@/db/client";
import { articles, items, itemSheets, sheetReviews } from "@/db/schema";
import { versionOf } from "@/drafts/version";
import { discardItem, discardItems, undoDiscard } from "@/inbox/queries";
import { answerReview, requestReview } from "@/reviews/queries";
import { sheetFormFromSheet } from "@/sheets/form";
import type { SheetInput } from "@/sheets/input";
import { editSheet, getSheet, keepItem, returnToInbox } from "@/sheets/queries";
import { getTeamWeek, type MemberWeek } from "@/today/team";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack, addUser } from "../helpers/inbox";

const DAY = 24 * 60 * 60 * 1000;
// Tuesday 15 December 2026 at noon in Paris. Its week runs from Sunday 13 at 23:00 UTC to Sunday 20 at 23:00 UTC.
const TUESDAY = new Date("2026-12-15T11:00:00Z");
const LAST_WEEK = new Date("2026-12-10T11:00:00Z");
const NEXT_WEEK = new Date("2026-12-22T11:00:00Z");
const FIRST_INSTANT = new Date("2026-12-13T23:00:00Z");
const LAST_INSTANT = new Date("2026-12-20T22:59:59.999Z");

const SHEET: SheetInput = {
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
};

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  await addPack(db, "salesforce");
  await addPack(db, "design-web");
  await addUser(db, "bruno");
  await addUser(db, "alice");
});

afterEach(async () => {
  await closeTestDb(db);
});

const of = (members: MemberWeek[], id: string) => members.find((member) => member.id === id);
const teamOf = async (id: string, now = TUESDAY) => of((await getTeamWeek(db, now)).members, id);

/** Who saves, without saying from which version. */
const editor = (userId: string) => ({ userId, base: null });

const decided = (by: string | null, at: Date, state: "discarded" | "retained" | "expired" | "new" = "discarded") =>
  addItem(db, "salesforce", { state, decidedBy: by, decidedAt: at });

async function addSheet(authorId: string | null, createdAt: Date, updatedAt = createdAt): Promise<number> {
  const itemId = await addItem(db, "salesforce", { state: "retained" });
  await db.insert(itemSheets).values({ itemId, ...SHEET, authorId, createdAt, updatedAt });
  return itemId;
}

async function addReview(answeredBy: string | null, answeredAt: Date | null, requestedAt = LAST_WEEK): Promise<void> {
  const itemId = await addItem(db, "salesforce", { state: "retained" });
  await db.insert(sheetReviews).values({ itemId, requestedBy: "alice", requestedAt, answeredBy, answeredAt });
}

const addArticle = (slug: string, authorId: string | null, publishedAt: Date | null) =>
  db.insert(articles).values({
    packId: "salesforce",
    slug,
    title: slug,
    lang: "en",
    authorId,
    state: publishedAt ? "published" : "draft",
    publishedAt,
  });

describe("getTeamWeek", () => {
  it("lists every member by name, with zeros for one who did nothing", async () => {
    await decided("bruno", TUESDAY);

    expect(await getTeamWeek(db, TUESDAY)).toEqual({
      week: "2026-12-14",
      members: [
        { id: "alice", name: "Member alice", sorted: 0, sheets: 0, reviews: 0, articles: 0 },
        { id: "bruno", name: "Member bruno", sorted: 1, sheets: 0, reviews: 0, articles: 0 },
      ],
    });
  });

  it("is empty without any account", async () => {
    await db.delete(user);

    expect((await getTeamWeek(db, TUESDAY)).members).toEqual([]);
  });

  it("counts from Monday at midnight in Paris, included, to the next Monday, excluded, for the four figures", async () => {
    const before = new Date(FIRST_INSTANT.getTime() - 1);
    const after = new Date(LAST_INSTANT.getTime() + 1);
    for (const [index, at] of [before, FIRST_INSTANT, LAST_INSTANT, after].entries()) {
      await decided("alice", at);
      await addSheet("alice", at);
      await addReview("alice", at);
      await addArticle(`article-${index}`, "alice", at);
    }

    const two = { sorted: 2, sheets: 2, reviews: 2, articles: 2 };
    const one = { sorted: 1, sheets: 1, reviews: 1, articles: 1 };
    expect(await teamOf("alice", LAST_INSTANT)).toMatchObject(two);
    expect(await teamOf("alice", before)).toMatchObject(one);
    expect(await teamOf("alice", after)).toMatchObject(one);
  });

  it("counts the items of every pack, kept or discarded", async () => {
    await decided("alice", TUESDAY, "retained");
    await decided("alice", TUESDAY);
    await addItem(db, "design-web", { state: "discarded", decidedBy: "alice", decidedAt: TUESDAY });

    expect((await teamOf("alice"))?.sorted).toBe(3);
  });

  it("counts each item of a bulk discard, and none once it is undone", async () => {
    const now = new Date();
    const ids = [await addItem(db, "salesforce"), await addItem(db, "salesforce"), await addItem(db, "salesforce")];
    await discardItems(db, ids, { packId: "salesforce", userId: "alice" });
    expect((await teamOf("alice", now))?.sorted).toBe(3);

    const [{ at }] = await db.select({ at: items.decidedAt }).from(items).where(eq(items.id, ids[0]));
    // PGlite keeps microseconds that a Date loses: the moment is rounded for the undo to find it.
    await db.update(items).set({ decidedAt: at });
    expect(await undoDiscard(db, at!.getTime() * 1000, "alice")).toBe(3);
    expect((await teamOf("alice", now))?.sorted).toBe(0);
  });

  it("counts no expired item, nor one put back in the inbox", async () => {
    await addItem(db, "salesforce", { collectedAt: new Date(TUESDAY.getTime() - 70 * DAY) });
    expect((await tidyItems(db, TUESDAY)).expired).toBe(1);
    // Rows that should not exist, but would still be nobody's sorting.
    await decided("alice", TUESDAY, "expired");
    await decided("alice", TUESDAY, "new");
    expect((await teamOf("alice"))?.sorted).toBe(0);

    const now = new Date();
    const id = await addItem(db, "salesforce");
    await keepItem(db, id, SHEET, editor("alice"));
    expect(await teamOf("alice", now)).toMatchObject({ sorted: 1, sheets: 1 });
    await returnToInbox(db, id);
    // The sheet was written and stays; the item is to sort again.
    expect(await teamOf("alice", now)).toMatchObject({ sorted: 0, sheets: 1 });
  });

  it("gives an item put back then sorted by another member to that one, and the sheet to its first author", async () => {
    const now = new Date();
    const id = await addItem(db, "salesforce");
    await keepItem(db, id, SHEET, editor("alice"));
    await returnToInbox(db, id);
    await keepItem(db, id, SHEET, editor("bruno"));

    expect(await teamOf("alice", now)).toMatchObject({ sorted: 0, sheets: 1 });
    expect(await teamOf("bruno", now)).toMatchObject({ sorted: 1, sheets: 0 });
  });

  it("does not count a sheet written earlier and edited this week", async () => {
    const now = new Date();
    const itemId = await addSheet("alice", new Date(now.getTime() - 30 * DAY));
    expect(await editSheet(db, itemId, { ...SHEET, summary: "Edited." }, { userId: "alice", base: versionOf(sheetFormFromSheet((await getSheet(db, itemId))!), false) })).toBe(true);

    expect((await teamOf("alice", now))?.sheets).toBe(0);
  });

  it("counts a review for who answered, when they did, and no open request", async () => {
    await addReview("bruno", TUESDAY, LAST_WEEK);
    await addReview("bruno", LAST_WEEK, LAST_WEEK);
    await addReview(null, null, TUESDAY);

    const { members } = await getTeamWeek(db, TUESDAY);
    expect(of(members, "bruno")?.reviews).toBe(1);
    expect(of(members, "alice")?.reviews).toBe(0);
  });

  it("counts a review made in the application", async () => {
    const now = new Date();
    const itemId = await addSheet("alice", LAST_WEEK);
    await requestReview(db, itemId, "alice", "");
    const [{ id }] = await db.select({ id: sheetReviews.id }).from(sheetReviews);
    expect(await answerReview(db, { itemId, reviewId: id, userId: "bruno", note: "" })).toBe("done");

    expect((await teamOf("bruno", now))?.reviews).toBe(1);
  });

  it("counts an article the week it was published, not when started nor corrected", async () => {
    const { id } = await createArticle(
      db,
      { packId: "salesforce", title: "Agents", lang: "en", slug: "agents", authorId: "alice" },
      LAST_WEEK,
    );
    const changes = { title: "Agents", slug: { value: "agents", auto: false }, lang: "en" as const, body: "Text.", itemIds: [] };
    expect((await teamOf("alice", LAST_WEEK))?.articles).toBe(0);

    await saveArticle(db, id, changes, true, TUESDAY, editor("alice"));
    await saveArticle(db, id, { ...changes, body: "Corrected." }, false, NEXT_WEEK, editor("alice"));

    expect((await teamOf("alice", LAST_WEEK))?.articles).toBe(0);
    expect((await teamOf("alice", TUESDAY))?.articles).toBe(1);
    expect((await teamOf("alice", NEXT_WEEK))?.articles).toBe(0);
  });

  it("goes on without a deleted account, whose work is nobody else's", async () => {
    const id = await addItem(db, "salesforce");
    await discardItem(db, id, "bruno");
    await decided("bruno", TUESDAY);
    await addSheet("bruno", TUESDAY);
    await addReview("bruno", TUESDAY);
    await addArticle("by-bruno", "bruno", TUESDAY);
    await db.delete(user).where(eq(user.id, "bruno"));

    expect((await getTeamWeek(db, TUESDAY)).members).toEqual([
      { id: "alice", name: "Member alice", sorted: 0, sheets: 0, reviews: 0, articles: 0 },
    ]);
  });
});
