import { and, desc, eq, isNotNull, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { user } from "@/db/auth-schema";
import type { Db } from "@/db/client";
import { items, sheetReviews } from "@/db/schema";

/** A review request of a sheet, with its answer once there is one, as the sheet page shows it. */
export type Review = {
  id: number;
  /** The member who asked; null when their account was deleted. */
  requestedBy: string | null;
  requesterName: string | null;
  requestNote: string;
  requestedAt: Date;
  /** Null while the request is open, or when the answering account was deleted. */
  answererName: string | null;
  answerNote: string;
  /** Null while the request is open. */
  answeredAt: Date | null;
};

/** The reviews of a sheet: the open request, if any, and the answered ones, newest first. */
export type SheetReviews = { open: Review | null; past: Review[] };

/** What happens to an answer or a withdrawal: `not_allowed` when the request exists but is not the member's to act on. */
export type ReviewChange = "done" | "not_allowed" | "unchanged";

const requester = alias(user, "requester");
const answerer = alias(user, "answerer");

/** The condition that joins an item to its open review request, if it has one: there is at most one. */
export function openReviewOf(itemId: number | typeof items.id): SQL {
  return and(eq(sheetReviews.itemId, itemId), isNull(sheetReviews.answeredAt)) as SQL;
}

/**
 * An open request made by anyone but `userId`, for a query that left-joins the open request with
 * `openReviewOf`. A request whose author's account was deleted counts: someone else asked, and only the
 * others can answer it.
 */
export function awaitingReviewBy(userId: string): SQL {
  return and(
    isNotNull(sheetReviews.id),
    or(isNull(sheetReviews.requestedBy), ne(sheetReviews.requestedBy, userId)),
  ) as SQL;
}

/**
 * Asks for a review of the sheet of a retained item. False, with nothing written, when the item is not
 * retained or already has an open request. The item row is locked while the request is written, so a return
 * to the inbox waits for it; the partial unique index refuses a second open request even when two members ask
 * at the same time.
 */
export async function requestReview(db: Db, itemId: number, userId: string, note: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [retained] = await tx
      .select({ id: items.id })
      .from(items)
      .where(and(eq(items.id, itemId), eq(items.state, "retained")))
      .for("share");
    if (!retained) {
      return false;
    }
    const inserted = await tx
      .insert(sheetReviews)
      .values({ itemId, requestedBy: userId, requestNote: note })
      .onConflictDoNothing()
      .returning({ id: sheetReviews.id });
    return inserted.length > 0;
  });
}

/** Whether `reviewId` is the open request of `itemId`. */
async function isOpen(db: Db, itemId: number, reviewId: number): Promise<boolean> {
  const [row] = await db
    .select({ id: sheetReviews.id })
    .from(sheetReviews)
    .where(and(eq(sheetReviews.id, reviewId), openReviewOf(itemId)));
  return row !== undefined;
}

/**
 * Marks the open request `reviewId` of an item done, with an optional note. A member cannot answer their own
 * request: `not_allowed`. `unchanged` when it is no longer open (answered or withdrawn in the meantime), or
 * is not a request of this item.
 */
export async function answerReview(
  db: Db,
  change: { itemId: number; reviewId: number; userId: string; note: string },
): Promise<ReviewChange> {
  const answered = await db
    .update(sheetReviews)
    .set({ answeredBy: change.userId, answerNote: change.note, answeredAt: sql`now()` })
    .where(
      and(
        eq(sheetReviews.id, change.reviewId),
        openReviewOf(change.itemId),
        or(isNull(sheetReviews.requestedBy), ne(sheetReviews.requestedBy, change.userId)),
      ),
    )
    .returning({ id: sheetReviews.id });
  if (answered.length > 0) {
    return "done";
  }
  // Still open after the update: it is the member's own request.
  return (await isOpen(db, change.itemId, change.reviewId)) ? "not_allowed" : "unchanged";
}

/**
 * Withdraws the open request `reviewId` of an item. Only the member who asked can: `not_allowed` for anyone
 * else. The row is deleted rather than marked answered, since no review took place: the history only holds
 * reviews that were done. `unchanged` when the request is no longer open.
 */
export async function withdrawReview(
  db: Db,
  change: { itemId: number; reviewId: number; userId: string },
): Promise<ReviewChange> {
  const deleted = await db
    .delete(sheetReviews)
    .where(
      and(
        eq(sheetReviews.id, change.reviewId),
        openReviewOf(change.itemId),
        eq(sheetReviews.requestedBy, change.userId),
      ),
    )
    .returning({ id: sheetReviews.id });
  if (deleted.length > 0) {
    return "done";
  }
  return (await isOpen(db, change.itemId, change.reviewId)) ? "not_allowed" : "unchanged";
}

/** The reviews of an item's sheet, with the names of who asked and who answered. */
export async function getSheetReviews(db: Db, itemId: number): Promise<SheetReviews> {
  const rows = await db
    .select({
      id: sheetReviews.id,
      requestedBy: sheetReviews.requestedBy,
      requesterName: requester.name,
      requestNote: sheetReviews.requestNote,
      requestedAt: sheetReviews.requestedAt,
      answererName: answerer.name,
      answerNote: sheetReviews.answerNote,
      answeredAt: sheetReviews.answeredAt,
    })
    .from(sheetReviews)
    .leftJoin(requester, eq(sheetReviews.requestedBy, requester.id))
    .leftJoin(answerer, eq(sheetReviews.answeredBy, answerer.id))
    .where(eq(sheetReviews.itemId, itemId))
    .orderBy(desc(sheetReviews.requestedAt), desc(sheetReviews.id));
  return {
    open: rows.find((row) => row.answeredAt === null) ?? null,
    past: rows.filter((row) => row.answeredAt !== null),
  };
}

/**
 * How many retained items wait for a review by `userId`: those with an open request made by another member.
 * One count, for the header of every page.
 */
export async function countToReview(db: Db, userId: string): Promise<number> {
  const [row] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(items)
    .innerJoin(sheetReviews, openReviewOf(items.id))
    .where(and(eq(items.state, "retained"), awaitingReviewBy(userId)));
  return row?.total ?? 0;
}
