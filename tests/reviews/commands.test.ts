import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SessionUser } from "@/auth/session";
import { user } from "@/db/auth-schema";
import type { Db } from "@/db/client";
import { items, sheetReviews } from "@/db/schema";
import type { CommandDeps } from "@/inbox/commands";
import { answerReviewCommand, requestReviewCommand, withdrawReviewCommand } from "@/reviews/commands";
import { REVIEW_NOTE_MAX_LENGTH } from "@/reviews/fields";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack, addUser } from "../helpers/inbox";

const PACK = "salesforce";
const ALICE: SessionUser = { id: "alice", email: "alice@example.com", name: "Alice", handle: "alice" };
const BRUNO: SessionUser = { id: "bruno", email: "bruno@example.com", name: "Bruno", handle: "bruno" };

let db: Db;
let itemId: number;
let alice: CommandDeps;
let bruno: CommandDeps;
let anonymous: CommandDeps;

beforeEach(async () => {
  db = await createTestDb();
  await addPack(db, PACK);
  await addUser(db, ALICE.id);
  await addUser(db, BRUNO.id);
  itemId = await addItem(db, PACK, { state: "retained", decidedBy: ALICE.id, decidedAt: new Date() });
  alice = { db, getUser: async () => ALICE };
  bruno = { db, getUser: async () => BRUNO };
  anonymous = { db, getUser: async () => null };
});

afterEach(async () => {
  await closeTestDb(db);
});

async function reviews() {
  return db.select().from(sheetReviews).orderBy(sheetReviews.id);
}

/** Asks for a review of `item` as Alice and returns the id of the open request. */
async function ask(note = "", item = itemId): Promise<number> {
  expect(await requestReviewCommand(alice, { item: String(item), note })).toEqual({ status: "done", itemId: item });
  const [row] = await db.select().from(sheetReviews).where(eq(sheetReviews.itemId, item));
  return row.id;
}

describe("requestReviewCommand", () => {
  it("opens a request on a retained item, with the member and the note", async () => {
    expect(await requestReviewCommand(alice, { item: String(itemId), note: "  Is the impact right?\r\nThanks  " })).toEqual(
      { status: "done", itemId },
    );
    expect(await reviews()).toEqual([
      {
        id: expect.any(Number),
        itemId,
        requestedBy: ALICE.id,
        requestNote: "Is the impact right?\nThanks",
        requestedAt: expect.any(Date),
        answeredBy: null,
        answerNote: "",
        answeredAt: null,
      },
    ]);
  });

  it("accepts a request without a note", async () => {
    expect(await requestReviewCommand(alice, { item: String(itemId), note: null })).toEqual({ status: "done", itemId });
    expect((await reviews())[0].requestNote).toBe("");
  });

  it("refuses a caller without a session, before reading the input", async () => {
    expect(await requestReviewCommand(anonymous, { item: String(itemId), note: "" })).toEqual({ status: "forbidden" });
    expect(await requestReviewCommand(anonymous, { item: "nope", note: "x".repeat(1000) })).toEqual({
      status: "forbidden",
    });
    expect(await reviews()).toEqual([]);
  });

  it("refuses a malformed item id or a note that is too long", async () => {
    expect(await requestReviewCommand(alice, { item: "12abc", note: "" })).toEqual({ status: "invalid" });
    expect(
      await requestReviewCommand(alice, { item: String(itemId), note: "x".repeat(REVIEW_NOTE_MAX_LENGTH + 1) }),
    ).toEqual({ status: "invalid", errors: { note: "too_long" } });
    // Exactly the limit is fine.
    expect(await requestReviewCommand(alice, { item: String(itemId), note: "x".repeat(REVIEW_NOTE_MAX_LENGTH) })).toEqual({
      status: "done",
      itemId,
    });
  });

  it("only opens a request on a retained item", async () => {
    for (const state of ["new", "discarded", "filtered"] as const) {
      const other = await addItem(db, PACK, { state });
      expect(await requestReviewCommand(alice, { item: String(other), note: "" })).toEqual({
        status: "unchanged",
        itemId: other,
      });
    }
    expect(await requestReviewCommand(alice, { item: "999999", note: "" })).toEqual({ status: "unchanged", itemId: 999999 });
    expect(await reviews()).toEqual([]);
  });

  it("keeps one open request per item, whoever asks", async () => {
    await ask("First");
    expect(await requestReviewCommand(alice, { item: String(itemId), note: "Again" })).toEqual({
      status: "unchanged",
      itemId,
    });
    expect(await requestReviewCommand(bruno, { item: String(itemId), note: "Me too" })).toEqual({
      status: "unchanged",
      itemId,
    });
    expect((await reviews()).map((row) => row.requestNote)).toEqual(["First"]);
  });

  it("opens a single request when two members ask at the same time", async () => {
    const results = await Promise.all([
      requestReviewCommand(alice, { item: String(itemId), note: "Alice" }),
      requestReviewCommand(bruno, { item: String(itemId), note: "Bruno" }),
      requestReviewCommand(alice, { item: String(itemId), note: "Alice again" }),
    ]);
    expect(results.filter((result) => result.status === "done")).toHaveLength(1);
    expect(results.filter((result) => result.status === "unchanged")).toHaveLength(2);
    expect(await reviews()).toHaveLength(1);
  });

  it("opens a new request once the previous one is answered", async () => {
    const first = await ask("First");
    await answerReviewCommand(bruno, { item: String(itemId), review: String(first), note: "" });
    await ask("Second");
    expect((await reviews()).map((row) => row.requestNote)).toEqual(["First", "Second"]);
  });
});

describe("answerReviewCommand", () => {
  it("marks the request done by another member, with the note", async () => {
    const review = await ask("Is the impact right?");
    expect(await answerReviewCommand(bruno, { item: String(itemId), review: String(review), note: " Yes, high. " })).toEqual(
      { status: "done", itemId },
    );
    const [row] = await reviews();
    expect(row).toMatchObject({ answeredBy: BRUNO.id, answerNote: "Yes, high.", answeredAt: expect.any(Date) });
  });

  it("refuses the member who asked", async () => {
    const review = await ask();
    expect(await answerReviewCommand(alice, { item: String(itemId), review: String(review), note: "Fine" })).toEqual({
      status: "not_allowed",
      itemId,
    });
    expect((await reviews())[0].answeredAt).toBeNull();
  });

  it("lets any member answer a request whose author's account was deleted", async () => {
    const review = await ask();
    await db.delete(user).where(eq(user.id, ALICE.id));
    expect(await answerReviewCommand(bruno, { item: String(itemId), review: String(review), note: "" })).toEqual({
      status: "done",
      itemId,
    });
  });

  it("only answers an open request of this item", async () => {
    const review = await ask();
    const other = await addItem(db, PACK, { state: "retained" });
    // The review belongs to another item.
    expect(await answerReviewCommand(bruno, { item: String(other), review: String(review), note: "" })).toEqual({
      status: "unchanged",
      itemId: other,
    });
    expect(await answerReviewCommand(bruno, { item: String(itemId), review: String(review), note: "Done" })).toEqual({
      status: "done",
      itemId,
    });
    // Already answered: the first answer stays.
    expect(await answerReviewCommand(bruno, { item: String(itemId), review: String(review), note: "Again" })).toEqual({
      status: "unchanged",
      itemId,
    });
    expect((await reviews())[0].answerNote).toBe("Done");
  });

  it("checks the session first, then the ids, then the note", async () => {
    const review = await ask();
    expect(await answerReviewCommand(anonymous, { item: "x", review: "y", note: 1 })).toEqual({ status: "forbidden" });
    expect(await answerReviewCommand(bruno, { item: String(itemId), review: "nope", note: "" })).toEqual({
      status: "invalid",
    });
    expect(
      await answerReviewCommand(bruno, {
        item: String(itemId),
        review: String(review),
        note: "x".repeat(REVIEW_NOTE_MAX_LENGTH + 1),
      }),
    ).toEqual({ status: "invalid", errors: { note: "too_long" } });
    expect((await reviews())[0].answeredAt).toBeNull();
  });
});

describe("withdrawReviewCommand", () => {
  it("deletes the open request of the member who asked", async () => {
    const review = await ask("Please check");
    expect(await withdrawReviewCommand(alice, { item: String(itemId), review: String(review) })).toEqual({
      status: "done",
      itemId,
    });
    expect(await reviews()).toEqual([]);
    // The item can be offered for review again.
    await ask();
  });

  it("refuses anyone but the member who asked", async () => {
    const review = await ask();
    expect(await withdrawReviewCommand(bruno, { item: String(itemId), review: String(review) })).toEqual({
      status: "not_allowed",
      itemId,
    });
    expect(await reviews()).toHaveLength(1);
  });

  it("leaves an answered request in the history", async () => {
    const review = await ask();
    await answerReviewCommand(bruno, { item: String(itemId), review: String(review), note: "" });
    expect(await withdrawReviewCommand(alice, { item: String(itemId), review: String(review) })).toEqual({
      status: "unchanged",
      itemId,
    });
    expect(await reviews()).toHaveLength(1);
  });

  it("refuses a caller without a session, or malformed ids", async () => {
    const review = await ask();
    expect(await withdrawReviewCommand(anonymous, { item: String(itemId), review: String(review) })).toEqual({
      status: "forbidden",
    });
    expect(await withdrawReviewCommand(alice, { item: String(itemId), review: undefined })).toEqual({ status: "invalid" });
    expect(await reviews()).toHaveLength(1);
  });

  it("does not touch the item", async () => {
    const before = (await db.select().from(items).where(eq(items.id, itemId)))[0];
    const review = await ask();
    await withdrawReviewCommand(alice, { item: String(itemId), review: String(review) });
    expect((await db.select().from(items).where(eq(items.id, itemId)))[0]).toEqual(before);
  });
});
