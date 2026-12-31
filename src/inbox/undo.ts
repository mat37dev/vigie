/*
 * The undo bar of the inbox: which bar to show, and where the keyboard focus goes after a discard or an undo.
 * Pure functions, so the client components that use them stay thin.
 */

import type { DiscardReason } from "./reasons";

/** Name of the cookie that remembers the undo bar the member closed, so the next render does not bring it back. */
export const UNDO_DISMISSED_COOKIE = "vigie-undo-closed";

/** How many closed bars the cookie remembers: more than can be offered within the ten minutes of an undo. */
const CLOSED_KEYS_KEPT = 8;

const KEY_PATTERN = /^(discard|read)-\d+-\d+$/;

/** The keys of the closed bars, read from the cookie; anything that is not a key is ignored. */
export function parseClosedKeys(value: string | undefined): string[] {
  return (value ?? "").split(".").filter((key) => KEY_PATTERN.test(key));
}

/** The cookie value once `key` is closed too: the latest keys only, each once. */
export function addClosedKey(value: string | undefined, key: string): string {
  const keys = parseClosedKeys(value).filter((other) => other !== key);
  return [...keys, key].slice(-CLOSED_KEYS_KEPT).join(".");
}

/** What can be undone: the last discard, of one item or of many, or the last "Mark these as read". */
export type Undoable =
  | { kind: "discard"; id: number; itemId: number; title: string; count: number; reason: DiscardReason | null; at: Date }
  | { kind: "read"; id: number; count: number; at: Date };

/** One key per undoable action: a new discard of the same item later gets a new key. */
export function undoKey(undoable: Pick<Undoable, "kind" | "id" | "at">): string {
  return `${undoable.kind}-${undoable.id}-${undoable.at.getTime()}`;
}

/** What the undo action answers: done, or nothing to undo because the item or the batch changed meanwhile. */
export type UndoResult = { status: "done" | "stale"; key: string };

/** What the bar shows: the offer to undo, the notice that there was nothing left to undo, or nothing. */
export type UndoBarView = { show: "offer"; key: string } | { show: "stale"; key: string } | { show: "none" };

/** The last answer of the undo action, with the offer the page made once it came back. */
export type UndoAnswer = { result: UndoResult; offerKey: string | null };

/**
 * After an undo that found nothing to undo, the notice says so until the member closes it or acts again (the
 * page then offers another undo). Otherwise the bar offers the undo of the latest action, unless the member
 * closed it or it is the one just answered.
 */
export function undoBarView(offerKey: string | null, answer: UndoAnswer | null, closed: ReadonlySet<string>): UndoBarView {
  if (answer?.result.status === "stale" && answer.offerKey === offerKey && !closed.has(answer.result.key)) {
    return { show: "stale", key: answer.result.key };
  }
  if (offerKey !== null && offerKey !== answer?.result.key && !closed.has(offerKey)) {
    return { show: "offer", key: offerKey };
  }
  return { show: "none" };
}

/** Where the focus should go once the list is drawn again, recorded when a form of the inbox is sent. */
export type PendingFocus =
  | { after: "discard"; index: number }
  | { after: "undo"; itemId: number | null }
  | { after: "row"; itemId: number; index: number };

/**
 * The place the focus should aim for after a bulk discard: how many of the rows shown before the anchor will stay.
 * The anchor is the row the member acted from or, without one, the first row that goes.
 */
export function batchDiscardIndex(rows: readonly number[], discarded: ReadonlySet<number>, anchor: number | null): number {
  const from = anchor !== null && rows.includes(anchor) ? rows.indexOf(anchor) : rows.findIndex((id) => discarded.has(id));
  return rows.slice(0, Math.max(0, from)).filter((id) => !discarded.has(id)).length;
}

/**
 * The element to focus once the list changed, among the rows now shown (their item ids, in order): after a
 * discard, the row that took the place of the discarded one, else the last row, else the undo button; after an
 * undo, the item brought back, else the first row; after a change that keeps the row, that row, or the one at
 * its place when it left the view.
 */
export function focusTarget(pending: PendingFocus, rows: readonly number[]): { row: number } | "undo" | null {
  if (pending.after === "undo") {
    if (pending.itemId !== null && rows.includes(pending.itemId)) return { row: pending.itemId };
    return rows.length > 0 ? { row: rows[0] } : null;
  }
  if (pending.after === "row" && rows.includes(pending.itemId)) return { row: pending.itemId };
  if (rows.length === 0) return pending.after === "discard" ? "undo" : null;
  return { row: rows[Math.min(pending.index, rows.length - 1)] };
}
