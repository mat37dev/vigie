import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { user } from "@/db/auth-schema";
import type { Db } from "@/db/client";
import { items, itemSheets, sheetReviews, type ItemState } from "@/db/schema";
import { listRetained } from "@/retained/queries";
import { REVIEW_NOTE_MAX_LENGTH } from "@/reviews/fields";
import { answerReview, countToReview, getSheetReviews, requestReview, withdrawReview } from "@/reviews/queries";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack, addUser } from "../helpers/inbox";

const PACK = "salesforce";

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  await addPack(db, PACK);
  await addUser(db, "alice");
  await addUser(db, "bruno");
  await addUser(db, "chloe");
});

afterEach(async () => {
  await closeTestDb(db);
});

/** An item of the pack with a sheet by Alice, retained unless told otherwise. */
async function addSheetItem(state: ItemState = "retained", pack = PACK): Promise<number> {
  const id = await addItem(db, pack, { state, decidedBy: "alice", decidedAt: new Date() });
  await db.insert(itemSheets).values({
    itemId: id,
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
    authorId: "alice",
  });
  return id;
}

/** Inserts a review row directly, to set its dates; returns its id. */
async function addReview(values: Partial<typeof sheetReviews.$inferInsert> & { itemId: number }): Promise<number> {
  const [row] = await db.insert(sheetReviews).values(values).returning({ id: sheetReviews.id });
  return row.id;
}

/** Postgres error code of a rejected query (Drizzle wraps the driver error as `cause`). */
async function pgErrorCode(query: PromiseLike<unknown>): Promise<string | undefined> {
  try {
    await query;
  } catch (error) {
    return ((error as { cause?: { code?: string } }).cause ?? (error as { code?: string })).code;
  }
  return undefined;
}

describe("getSheetReviews", () => {
  it("returns the open request apart, and the answered ones newest first, with names", async () => {
    const itemId = await addSheetItem();
    const older = await addReview({
      itemId,
      requestedBy: "alice",
      requestNote: "First look?",
      requestedAt: new Date("2026-12-01T10:00:00Z"),
      answeredBy: "bruno",
      answerNote: "Fine.",
      answeredAt: new Date("2026-12-02T10:00:00Z"),
    });
    const newer = await addReview({
      itemId,
      requestedBy: "bruno",
      requestedAt: new Date("2026-12-04T10:00:00Z"),
      answeredBy: "alice",
      answeredAt: new Date("2026-12-05T10:00:00Z"),
    });
    const open = await addReview({ itemId, requestedBy: "alice", requestNote: "Again?", requestedAt: new Date("2026-12-06T10:00:00Z") });
    // Reviews of another item are not mixed in.
    await addReview({ itemId: await addSheetItem(), requestedBy: "chloe" });

    const reviews = await getSheetReviews(db, itemId);

    expect(reviews.open).toEqual({
      id: open,
      requestedBy: "alice",
      requesterName: "Member alice",
      requestNote: "Again?",
      requestedAt: new Date("2026-12-06T10:00:00Z"),
      answererName: null,
      answerNote: "",
      answeredAt: null,
    });
    expect(reviews.past.map((review) => review.id)).toEqual([newer, older]);
    expect(reviews.past[1]).toEqual({
      id: older,
      requestedBy: "alice",
      requesterName: "Member alice",
      requestNote: "First look?",
      requestedAt: new Date("2026-12-01T10:00:00Z"),
      answererName: "Member bruno",
      answerNote: "Fine.",
      answeredAt: new Date("2026-12-02T10:00:00Z"),
    });
  });

  it("is empty for a sheet that was never offered for review", async () => {
    expect(await getSheetReviews(db, await addSheetItem())).toEqual({ open: null, past: [] });
  });

  it("keeps the history of a deleted account, without its name", async () => {
    const itemId = await addSheetItem();
    const answered = await addReview({ itemId, requestedBy: "alice", answeredBy: "bruno", answeredAt: new Date() });
    await db.delete(user).where(eq(user.id, "bruno"));
    await db.delete(user).where(eq(user.id, "alice"));

    const [review] = (await getSheetReviews(db, itemId)).past;
    expect(review).toMatchObject({ id: answered, requestedBy: null, requesterName: null, answererName: null });
    expect(review.answeredAt).toBeInstanceOf(Date);
  });
});

describe("the reviews of a sheet in the database", () => {
  it("are deleted with their item", async () => {
    const itemId = await addSheetItem();
    const kept = await addSheetItem();
    await addReview({ itemId, requestedBy: "alice", answeredBy: "bruno", answeredAt: new Date() });
    await addReview({ itemId, requestedBy: "alice" });
    await addReview({ itemId: kept, requestedBy: "alice" });

    await db.delete(items).where(eq(items.id, itemId));

    expect((await db.select().from(sheetReviews)).map((row) => row.itemId)).toEqual([kept]);
  });

  it("allow a single open request per item, even for inserts at the same time", async () => {
    const itemId = await addSheetItem();
    const codes = await Promise.all([
      pgErrorCode(db.insert(sheetReviews).values({ itemId, requestedBy: "alice" })),
      pgErrorCode(db.insert(sheetReviews).values({ itemId, requestedBy: "bruno" })),
    ]);
    expect(codes.sort()).toEqual(["23505", undefined].sort());
    // Answered requests are not limited.
    await addReview({ itemId, requestedBy: "alice", answeredAt: new Date() });
    await addReview({ itemId, requestedBy: "alice", answeredAt: new Date() });
    expect(await db.select().from(sheetReviews)).toHaveLength(3);
  });

  it("refuse a note longer than the limit", async () => {
    const itemId = await addSheetItem();
    const long = "x".repeat(REVIEW_NOTE_MAX_LENGTH + 1);
    expect(await pgErrorCode(db.insert(sheetReviews).values({ itemId, requestNote: long }))).toBe("23514");
    expect(
      await pgErrorCode(db.insert(sheetReviews).values({ itemId, answerNote: long, answeredAt: new Date() })),
    ).toBe("23514");
    // The limit counts characters, not bytes.
    await addReview({ itemId, requestNote: "é".repeat(REVIEW_NOTE_MAX_LENGTH) });
  });
});

describe("requestReview, answerReview and withdrawReview", () => {
  it("open, answer and withdraw requests", async () => {
    const itemId = await addSheetItem();
    expect(await requestReview(db, itemId, "alice", "Check?")).toBe(true);
    expect(await requestReview(db, itemId, "bruno", "")).toBe(false);
    const open = (await getSheetReviews(db, itemId)).open!;

    expect(await answerReview(db, { itemId, reviewId: open.id, userId: "alice", note: "" })).toBe("not_allowed");
    expect(await withdrawReview(db, { itemId, reviewId: open.id, userId: "bruno" })).toBe("not_allowed");
    expect(await answerReview(db, { itemId, reviewId: open.id, userId: "bruno", note: "Ok" })).toBe("done");
    expect(await answerReview(db, { itemId, reviewId: open.id, userId: "chloe", note: "" })).toBe("unchanged");

    expect(await requestReview(db, itemId, "bruno", "")).toBe(true);
    const second = (await getSheetReviews(db, itemId)).open!;
    expect(await withdrawReview(db, { itemId, reviewId: second.id, userId: "bruno" })).toBe("done");
    expect(await withdrawReview(db, { itemId, reviewId: second.id, userId: "bruno" })).toBe("unchanged");
    expect(await getSheetReviews(db, itemId)).toMatchObject({ open: null, past: [{ id: open.id }] });
  });

  it("refuse a request on an item that is not retained", async () => {
    for (const state of ["new", "discarded", "filtered"] as const) {
      expect(await requestReview(db, await addSheetItem(state), "alice", "")).toBe(false);
    }
    expect(await db.select().from(sheetReviews)).toEqual([]);
  });
});

describe("countToReview", () => {
  it("counts the retained items with an open request made by another member", async () => {
    const askedByAlice = await addSheetItem();
    const askedByBruno = await addSheetItem();
    const answered = await addSheetItem();
    const backInInbox = await addSheetItem("new");
    await addSheetItem();
    await addPack(db, "other");
    const otherPack = await addSheetItem("retained", "other");

    await addReview({ itemId: askedByAlice, requestedBy: "alice" });
    await addReview({ itemId: askedByBruno, requestedBy: "bruno" });
    await addReview({ itemId: answered, requestedBy: "alice", answeredBy: "bruno", answeredAt: new Date() });
    await addReview({ itemId: backInInbox, requestedBy: "alice" });
    await addReview({ itemId: otherPack, requestedBy: "alice" });

    // Every pack counts; Bruno's own request and the answered one do not, nor an item that is no longer retained.
    expect(await countToReview(db, "bruno")).toBe(2);
    expect(await countToReview(db, "alice")).toBe(1);
    expect(await countToReview(db, "chloe")).toBe(3);
  });

  it("counts a request whose author's account was deleted for everyone", async () => {
    await addReview({ itemId: await addSheetItem(), requestedBy: "chloe" });
    await db.delete(user).where(eq(user.id, "chloe"));
    expect(await countToReview(db, "alice")).toBe(1);
    expect(await countToReview(db, "bruno")).toBe(1);
  });

  it("is zero without any request", async () => {
    await addSheetItem();
    expect(await countToReview(db, "alice")).toBe(0);
  });
});

describe("listRetained and the reviews", () => {
  it("gives each item its open request, with the name of who asked", async () => {
    const asked = await addSheetItem();
    const answered = await addSheetItem();
    const quiet = await addSheetItem();
    await addReview({ itemId: asked, requestedBy: "bruno" });
    await addReview({ itemId: answered, requestedBy: "bruno", answeredBy: "alice", answeredAt: new Date() });

    const { items: listed } = await listRetained(db, { packId: PACK, page: 1 });
    const byId = new Map(listed.map((item) => [item.id, item.review]));

    expect(byId.get(asked)).toEqual({ requestedBy: "bruno", requesterName: "Member bruno" });
    expect(byId.get(answered)).toBeNull();
    expect(byId.get(quiet)).toBeNull();
    // The open request does not repeat an item: answered requests are not joined.
    expect(listed).toHaveLength(3);
  });

  it("filters to the items another member asked to review, never one's own", async () => {
    const askedByAlice = await addSheetItem();
    const askedByBruno = await addSheetItem();
    const answered = await addSheetItem();
    await addSheetItem();
    await addReview({ itemId: askedByAlice, requestedBy: "alice" });
    await addReview({ itemId: askedByBruno, requestedBy: "bruno" });
    await addReview({ itemId: answered, requestedBy: "alice", answeredBy: "bruno", answeredAt: new Date() });

    const forBruno = await listRetained(db, { packId: PACK, page: 1, toReviewBy: "bruno" });
    expect(forBruno.items.map((item) => item.id)).toEqual([askedByAlice]);
    expect(forBruno.total).toBe(1);
    expect(forBruno.packTotal).toBe(4);

    const forAlice = await listRetained(db, { packId: PACK, page: 1, toReviewBy: "alice" });
    expect(forAlice.items.map((item) => item.id)).toEqual([askedByBruno]);

    const forChloe = await listRetained(db, { packId: PACK, page: 1, toReviewBy: "chloe" });
    expect(forChloe.items.map((item) => item.id).sort()).toEqual([askedByAlice, askedByBruno].sort());
  });

  it("matches the header count for the same member", async () => {
    for (let index = 0; index < 3; index++) {
      await addReview({ itemId: await addSheetItem(), requestedBy: index === 0 ? "bruno" : "alice" });
    }
    const listed = await listRetained(db, { packId: PACK, page: 1, toReviewBy: "bruno" });
    expect(listed.total).toBe(2);
    expect(await countToReview(db, "bruno")).toBe(2);
  });
});
