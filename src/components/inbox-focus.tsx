"use client";

import { useEffect, useRef } from "react";
import { batchDiscardIndex, focusTarget, type PendingFocus } from "@/inbox/undo";

/** How long a sent form may wait for the page to be drawn again before its focus no longer applies. */
const PENDING_MS = 10_000;

function rowIndex(row: Element): number {
  return [...document.querySelectorAll("[data-item-row]")].indexOf(row);
}

/** Where the focus should go once a form of the inbox has done its work, or null when it stays where it is. */
function pendingFor(form: HTMLFormElement, submitter: HTMLElement | null): PendingFocus | null {
  if (form.hasAttribute("data-undo-bar")) {
    const itemId = Number(form.dataset.undoItem);
    return { after: "undo", itemId: Number.isInteger(itemId) && itemId > 0 ? itemId : null };
  }
  if (form.dataset.batchDiscard !== undefined) {
    const rows = [...document.querySelectorAll("[data-item-row]")].map((row) => Number(row.getAttribute("data-item-row")));
    const discarded = new Set(String(new FormData(form).get("items")).split(",").map(Number));
    const anchor = Number(form.dataset.batchDiscard) || null;
    return { after: "discard", index: batchDiscardIndex(rows, discarded, anchor) };
  }
  const row = form.closest("[data-item-row]");
  const shortcut = submitter?.dataset.shortcut;
  if (!row || (shortcut !== "discard" && shortcut !== "read")) {
    return null;
  }
  const index = rowIndex(row);
  return shortcut === "discard"
    ? { after: "discard", index }
    : { after: "row", itemId: Number(row.getAttribute("data-item-row")), index };
}

/** True when the focus was lost (the control that had it is gone), or still sits in the undo bar after an undo. */
function focusLost(pending: PendingFocus): boolean {
  const active = document.activeElement;
  if (!active || active === document.body || !active.isConnected) {
    return true;
  }
  return pending.after === "undo" && active.closest("[data-undo-bar]") !== null;
}

/**
 * Keeps the keyboard focus in the list when a discard (of one item or of many), a change of read status or an undo redraws it: on the
 * row that took the discarded one's place, on the item brought back, or on the undo button when the list is
 * empty. Without it the focus falls back to the top of the page. Renders nothing.
 */
export function InboxFocus({ itemIds }: { itemIds: number[] }) {
  const pending = useRef<{ focus: PendingFocus; at: number } | null>(null);

  useEffect(() => {
    function onSubmit(event: SubmitEvent) {
      if (!(event.target instanceof HTMLFormElement)) {
        return;
      }
      // A reason may be sent while the discard it is about is being drawn: the focus still has to go to the next row.
      if (event.target.hasAttribute("data-discard-reasons")) {
        return;
      }
      const submitter = event.submitter instanceof HTMLElement ? event.submitter : null;
      const focus = pendingFor(event.target, submitter);
      pending.current = focus ? { focus, at: Date.now() } : null;
    }
    document.addEventListener("submit", onSubmit, true);
    return () => document.removeEventListener("submit", onSubmit, true);
  }, []);

  // Runs each time the page is drawn again, which gives this component a new list of ids.
  useEffect(() => {
    const entry = pending.current;
    if (!entry) {
      return;
    }
    pending.current = null;
    if (Date.now() - entry.at > PENDING_MS || !focusLost(entry.focus)) {
      return;
    }
    const target = focusTarget(entry.focus, itemIds);
    if (target === "undo") {
      document.querySelector<HTMLElement>("[data-undo-bar] button[type=submit]")?.focus();
    } else if (target !== null) {
      const rows = document.querySelectorAll<HTMLElement>("[data-item-row]");
      for (const row of rows) {
        const chosen = row.getAttribute("data-item-row") === String(target.row);
        // The same marking as the j and k shortcuts, so they carry on from this row.
        if (chosen) {
          row.setAttribute("aria-current", "true");
          row.focus();
          row.scrollIntoView({ block: "nearest" });
        } else {
          row.removeAttribute("aria-current");
        }
      }
    }
  }, [itemIds]);

  return null;
}
