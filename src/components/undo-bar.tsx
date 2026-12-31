"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { undo } from "@/app/[locale]/app/inbox/actions";
import { addClosedKey, UNDO_DISMISSED_COOKIE, type UndoAnswer, undoBarView } from "@/inbox/undo";
import type { DiscardReason } from "@/inbox/reasons";
import { DiscardReasons, type ReasonLabels } from "./discard-reasons";
import { buttonPrimary } from "./ui";

/**
 * What the page offers to undo: the kind and id sent back to the action, its key, the sentence shown, and the item
 * that takes the focus once a discard is undone. `reason` is why the discard was made, null when the member did not say.
 */
export type UndoOffer = {
  kind: "discard" | "read";
  id: number;
  key: string;
  message: string;
  itemId?: number;
  reason?: DiscardReason | null;
};

type Props = {
  locale: string;
  offer: UndoOffer | null;
  /** The bars the member closed earlier, remembered by a cookie so that drawing the page again does not bring them back. */
  closedKeys: string[];
  labels: { undo: string; close: string; stale: string; reasons: ReasonLabels };
};

const bar =
  "fixed inset-x-0 bottom-0 mx-auto flex max-w-page items-center gap-x-4 gap-y-2 bg-ink px-6 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] text-paper max-sm:px-4";
const closeButton =
  "inline-flex min-h-10 cursor-pointer items-center border-0 bg-transparent px-1 text-sm text-paper underline underline-offset-[0.15em]";

function readCookie(): string | undefined {
  const prefix = `${UNDO_DISMISSED_COOKIE}=`;
  return document.cookie
    .split("; ")
    .find((part) => part.startsWith(prefix))
    ?.slice(prefix.length);
}

/** Remembers a closed bar for as long as an undo is offered (ten minutes). */
function rememberClosed(key: string): void {
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${UNDO_DISMISSED_COOKIE}=${addClosedKey(readCookie(), key)}; Max-Age=600; Path=/; SameSite=Lax${secure}`;
}

/**
 * The bar at the bottom of the inbox that offers to undo the last discard or "Mark these as read". It can be
 * closed, asks why the items were discarded (optional), and says so when an undo found nothing left to undo. It stays mounted while the page is drawn again,
 * so the answer of the action outlives the new offer the page makes.
 */
export function UndoBar({ locale, offer, closedKeys, labels }: Props) {
  const [result, action, pending] = useActionState(undo, null);
  const [answer, setAnswer] = useState<UndoAnswer | null>(null);
  const [closed, setClosed] = useState<readonly string[]>([]);
  const closeRef = useRef<HTMLButtonElement>(null);

  // The action's answer comes back with the page drawn again: remember the offer made then, so a later
  // offer (a new discard) can be told from it.
  if (result !== null && result !== answer?.result) {
    setAnswer({ result, offerKey: offer?.key ?? null });
  }

  const view = undoBarView(offer?.key ?? null, answer, new Set([...closedKeys, ...closed]));
  const staleKey = view.show === "stale" ? view.key : null;

  useEffect(() => {
    // The undo button is gone: the focus goes to the notice's close button rather than to the top.
    if (staleKey !== null) {
      closeRef.current?.focus();
    }
  }, [staleKey]);

  function close(key: string) {
    rememberClosed(key);
    setClosed((keys) => [...keys, key]);
    // The bar is gone: the focus goes back to the list rather than to the top of the page.
    document.querySelector<HTMLElement>("[data-item-row]")?.focus();
  }

  if (view.show === "stale") {
    return (
      <div className={bar}>
        <p role="status" className="m-0 min-w-0 flex-1">
          {labels.stale}
        </p>
        <button ref={closeRef} type="button" className={closeButton} onClick={() => close(view.key)}>
          {labels.close}
        </button>
      </div>
    );
  }
  if (view.show === "none" || offer === null) {
    return null;
  }
  return (
    // The reasons have a line of their own, so that the title keeps its room.
    <div className={`${bar} flex-wrap`}>
      <form action={action} data-undo-bar data-undo-item={offer.itemId} className="m-0 flex min-w-0 basis-full items-center gap-4">
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="kind" value={offer.kind} />
        <input type="hidden" name="id" value={offer.id} />
        <input type="hidden" name="key" value={offer.key} />
        <p role="status" className="m-0 min-w-0 flex-1 truncate">
          {offer.message}
        </p>
        <button type="submit" className={buttonPrimary} disabled={pending}>
          {labels.undo}
        </button>
        <button type="button" className={closeButton} onClick={() => close(offer.key)}>
          {labels.close}
        </button>
      </form>
      {offer.kind === "discard" ? (
        <DiscardReasons locale={locale} discardId={offer.id} chosen={offer.reason ?? null} labels={labels.reasons} />
      ) : null}
    </div>
  );
}
