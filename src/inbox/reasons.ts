/*
 * Why a member discards an item. Optional: a discard is complete without a reason, which can be given right after
 * it, from the undo bar or with one key.
 */

/** The reasons in the order they are offered: the key of each is its place, from 1. */
export const DISCARD_REASONS = ["off-topic", "redundant", "shallow", "outdated"] as const;
export type DiscardReason = (typeof DISCARD_REASONS)[number];

/** A known reason, null for the empty value that takes the reason back, undefined for anything else. */
export function parseDiscardReason(value: unknown): DiscardReason | null | undefined {
  return value === "" ? null : DISCARD_REASONS.find((reason) => reason === value);
}

/** How long a reason may wait for the page to show the discard it is about. */
const WAIT_MS = 10_000;

/** A discard sent to the server that the page does not show yet. */
type SentDiscard = { itemIds: ReadonlySet<number>; at: number; reason: DiscardReason | null };

/**
 * Ties a reason typed on the keyboard to the discard it is about. The undo bar takes a moment to show a discard: a
 * key pressed meanwhile must not reach the older discard the bar still shows. It waits for the right one instead,
 * and is dropped when that one never comes (the item was decided elsewhere).
 */
export class ReasonQueue {
  private sent: SentDiscard[] = [];

  /** A discard of these items was sent. Sent again before the page is drawn again (x pressed twice), it is the same one. */
  discarding(itemIds: readonly number[], now: number): void {
    this.sent = this.waiting(now);
    if (this.sent.some((discard) => itemIds.every((id) => discard.itemIds.has(id)))) return;
    this.sent = [...this.sent, { itemIds: new Set(itemIds), at: now, reason: null }];
  }

  /** Forgets everything: the member undid something, so what the bar shows is what they look at. */
  clear(): void {
    this.sent = [];
  }

  /** Whether a discard was sent that the page does not show yet. */
  pending(now: number): boolean {
    return this.waiting(now).length > 0;
  }

  /** A reason was typed: true when it is about the discard shown, false when it waits for the last one sent. */
  give(reason: DiscardReason, now: number): boolean {
    this.sent = this.waiting(now);
    const last = this.sent.at(-1);
    if (last === undefined) return true;
    last.reason = reason;
    return false;
  }

  /** The bar now shows the discard that `itemId` belongs to: the reason that waited for it, if any. */
  shown(itemId: number, now: number): DiscardReason | null {
    this.sent = this.waiting(now);
    const index = this.sent.findIndex((discard) => discard.itemIds.has(itemId));
    if (index < 0) return null;
    const { reason } = this.sent[index];
    // Those sent before it are settled too: their reason, if any, came too late to be shown.
    this.sent = this.sent.slice(index + 1);
    return reason;
  }

  private waiting(now: number): SentDiscard[] {
    return this.sent.filter((discard) => now - discard.at <= WAIT_MS);
  }
}
