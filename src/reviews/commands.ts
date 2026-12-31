import type { SessionUser } from "@/auth/session";
import type { CommandDeps, CommandResult } from "@/inbox/commands";
import { parseItemId } from "@/inbox/params";
import type { ReviewEvent } from "./discord";
import type { ReviewErrors } from "./fields";
import { parseReviewNote } from "./input";
import { answerReview, requestReview, type ReviewChange, withdrawReview } from "./queries";

export type ReviewDeps = CommandDeps & {
  /**
   * Tells the other members that a review was asked or done. Called once the change is saved, and only by the call
   * that made it: a second click, or a member who comes second, announces nothing. It must not throw or wait.
   */
  announce?: (event: ReviewEvent) => void;
};

/** Raw values as submitted by the review forms. */
export type RequestReviewInput = { item: unknown; note: unknown };
export type AnswerReviewInput = { item: unknown; review: unknown; note: unknown };
export type WithdrawReviewInput = { item: unknown; review: unknown };

/**
 * The result of an item command, plus a refused note, and `not_allowed` when the request is not the member's
 * to act on: answering their own request, or withdrawing someone else's. It is not `forbidden`, which means
 * no session and sends the caller to the login page.
 */
export type ReviewCommandResult =
  | CommandResult
  | { status: "invalid"; errors: ReviewErrors }
  | { status: "not_allowed"; itemId: number };

type Checked = { user: SessionUser; itemId: number; reviewId: number | null; note: string };

/**
 * Checks the session first, so nothing is read for an anonymous caller, then the ids, then the note. The
 * review id is only read when `withReview` is set; the note only when `withNote` is.
 */
async function check(
  deps: CommandDeps,
  input: { item: unknown; review?: unknown; note?: unknown },
  options: { withReview: boolean; withNote: boolean },
): Promise<ReviewCommandResult | Checked> {
  const user = await deps.getUser();
  if (!user) {
    return { status: "forbidden" };
  }
  const itemId = parseItemId(input.item);
  const reviewId = options.withReview ? parseItemId(input.review) : null;
  if (itemId === null || (options.withReview && reviewId === null)) {
    return { status: "invalid" };
  }
  if (!options.withNote) {
    return { user, itemId, reviewId, note: "" };
  }
  const note = parseReviewNote(input.note);
  if (!note.ok) {
    return { status: "invalid", errors: { note: note.code } };
  }
  return { user, itemId, reviewId, note: note.note };
}

function settled(change: ReviewChange | boolean, itemId: number): ReviewCommandResult {
  const status = change === true ? "done" : change === false ? "unchanged" : change;
  return { status, itemId };
}

/**
 * Asks the other members to review the sheet of a retained item, with an optional note. `unchanged` when the
 * item is not retained, or already has an open request.
 */
export async function requestReviewCommand(deps: ReviewDeps, input: RequestReviewInput): Promise<ReviewCommandResult> {
  const checked = await check(deps, input, { withReview: false, withNote: true });
  if ("status" in checked) {
    return checked;
  }
  const requested = await requestReview(deps.db, checked.itemId, checked.user.id, checked.note);
  if (requested) {
    deps.announce?.({ kind: "requested", itemId: checked.itemId, memberName: checked.user.name });
  }
  return settled(requested, checked.itemId);
}

/** Marks an open request done, with an optional note, for any member but the one who asked. */
export async function answerReviewCommand(deps: ReviewDeps, input: AnswerReviewInput): Promise<ReviewCommandResult> {
  const checked = await check(deps, input, { withReview: true, withNote: true });
  if ("status" in checked) {
    return checked;
  }
  const change = await answerReview(deps.db, {
    itemId: checked.itemId,
    reviewId: checked.reviewId as number,
    userId: checked.user.id,
    note: checked.note,
  });
  if (change === "done") {
    deps.announce?.({ kind: "answered", itemId: checked.itemId, memberName: checked.user.name });
  }
  return settled(change, checked.itemId);
}

/** Withdraws an open request, for the member who made it only. */
export async function withdrawReviewCommand(deps: CommandDeps, input: WithdrawReviewInput): Promise<ReviewCommandResult> {
  const checked = await check(deps, input, { withReview: true, withNote: false });
  if ("status" in checked) {
    return checked;
  }
  const change = await withdrawReview(deps.db, {
    itemId: checked.itemId,
    reviewId: checked.reviewId as number,
    userId: checked.user.id,
  });
  return settled(change, checked.itemId);
}
