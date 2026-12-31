"use client";

import { useTranslations } from "next-intl";
import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useRef, useSyncExternalStore } from "react";
import { moveIndex, SHORTCUTS, reasonOfKey, SHORTCUTS_STORAGE_KEY, shortcutAction } from "@/inbox/shortcuts";
import { type DiscardReason, ReasonQueue } from "@/inbox/reasons";
import { button, textButton } from "./ui";

// The setting lives in localStorage. Storage can be blocked (private windows, strict settings): the choice is
// then kept in memory until the page is reloaded.
let remembered = true;
const listeners = new Set<() => void>();

function readEnabled(): boolean {
  try {
    return window.localStorage.getItem(SHORTCUTS_STORAGE_KEY) !== "off";
  } catch {
    return remembered;
  }
}

function writeEnabled(enabled: boolean): void {
  remembered = enabled;
  try {
    if (enabled) {
      window.localStorage.removeItem(SHORTCUTS_STORAGE_KEY);
    } else {
      window.localStorage.setItem(SHORTCUTS_STORAGE_KEY, "off");
    }
  } catch {
    // Kept in memory only.
  }
  for (const listener of listeners) {
    listener();
  }
}

/** Follows the setting, also when another tab changes it. */
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

/**
 * Keeps Tab inside the help: from its last control back to the first, and the other way with Shift. A modal
 * dialog already makes the page behind it inert, but browsers let Tab leave for their own toolbar.
 */
export function trapFocus(event: ReactKeyboardEvent<HTMLDialogElement>): void {
  if (event.key !== "Tab") {
    return;
  }
  const controls = [...event.currentTarget.querySelectorAll<HTMLElement>("button, input, a[href]")];
  const first = controls[0];
  const last = controls[controls.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last?.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first?.focus();
  }
}

function itemRows(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>("[data-item-row]")];
}

/** The items a form of the inbox discards; null for a form that does something else. */
function discardedBy(form: HTMLFormElement, submitter: HTMLElement | null): number[] | null {
  if (form.dataset.batchDiscard !== undefined) {
    return String(new FormData(form).get("items")).split(",").map(Number);
  }
  return submitter?.dataset.shortcut === "discard" ? [Number(new FormData(form).get("item"))] : null;
}

function pressReason(reason: DiscardReason): void {
  document.querySelector<HTMLButtonElement>(`[data-discard-reasons] [data-reason=${reason}]`)?.click();
}

/**
 * The keyboard shortcuts of the inbox, and their help. Each shortcut presses the control of the item that has
 * the focus (its title link, its Keep link, its Discard or read button, its box) or of the page (the selection's
 * and the undo bar's buttons), so it does
 * exactly what a click does and needs no action of its own. j and k move the focus from row to row; the row is
 * outlined and named by its title for screen readers. The digits press the reasons of the undo bar, for the discard just
 * made: `lastDiscard` is the one the bar offers to undo, so a digit typed before the bar shows it can wait for it.
 */
export function InboxShortcuts({ lastDiscard }: { lastDiscard: { key: string; itemId: number } | null }) {
  const t = useTranslations("Shortcuts");
  const dialogRef = useRef<HTMLDialogElement>(null);
  // The server cannot know the setting: it renders the default, on.
  const enabled = useSyncExternalStore(subscribe, readEnabled, () => true);
  // The last row moved to, and its place: a discard removes the row, and the one now at its place is the next.
  const last = useRef<{ row: HTMLElement | null; index: number }>({ row: null, index: -1 });

  const reasons = useRef(new ReasonQueue());
  const discardKey = lastDiscard?.key;
  const discardItemId = lastDiscard?.itemId;

  useEffect(() => {
    function onSubmit(event: SubmitEvent) {
      if (!(event.target instanceof HTMLFormElement)) {
        return;
      }
      if (event.target.hasAttribute("data-undo-bar")) {
        reasons.current.clear();
        return;
      }
      const itemIds = discardedBy(event.target, event.submitter instanceof HTMLElement ? event.submitter : null);
      if (itemIds) {
        reasons.current.discarding(itemIds, Date.now());
      }
    }
    document.addEventListener("submit", onSubmit, true);
    return () => document.removeEventListener("submit", onSubmit, true);
  }, []);

  // The bar shows another discard: a reason typed for it in the meantime can now be given.
  useEffect(() => {
    if (discardKey === undefined || discardItemId === undefined) {
      return;
    }
    const reason = reasons.current.shown(discardItemId, Date.now());
    if (reason) {
      pressReason(reason);
    }
  }, [discardKey, discardItemId]);

  useEffect(() => {
    function focusRow(rows: HTMLElement[], index: number) {
      const row = rows[index];
      if (!row) {
        return;
      }
      for (const other of rows) {
        other.removeAttribute("aria-current");
      }
      row.setAttribute("aria-current", "true");
      row.focus();
      row.scrollIntoView({ block: "nearest" });
      last.current = { row, index };
    }

    /** The row the member is on: the one holding the focus, else the last one moved to if it is still there. */
    function currentIndex(rows: HTMLElement[]): number {
      const focused = document.activeElement?.closest<HTMLElement>("[data-item-row]");
      const row = focused ?? (last.current.row?.isConnected ? last.current.row : null);
      return row ? rows.indexOf(row) : -1;
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented) {
        return;
      }
      const target = event.target instanceof HTMLElement ? event.target : document.body;
      const rows = itemRows();
      const action = shortcutAction(
        event,
        {
          tagName: target.tagName,
          inputType: target instanceof HTMLInputElement ? target.type : undefined,
          isContentEditable: target.isContentEditable,
          isItemRow: target.hasAttribute("data-item-row"),
        },
        {
          enabled,
          dialogOpen: document.querySelector("dialog[open]") !== null,
          undoShown: document.querySelector("[data-undo-bar]") !== null,
          reasonAsked: document.querySelector("[data-discard-reasons]") !== null || reasons.current.pending(Date.now()),
          hasSelection: document.querySelector("[data-shortcut=discard-selected]") !== null,
          hasItems: rows.length > 0,
        },
      );
      if (action === null) {
        return;
      }
      event.preventDefault();

      if (action === "help") {
        dialogRef.current?.showModal();
        return;
      }
      if (action === "reason") {
        const reason = reasonOfKey(event);
        if (reason && reasons.current.give(reason, Date.now())) {
          pressReason(reason);
        }
        return;
      }
      if (action === "undo") {
        document.querySelector<HTMLButtonElement>("[data-undo-bar] button[type=submit]")?.click();
        return;
      }
      if (action === "discardSelected") {
        document.querySelector<HTMLButtonElement>("[data-shortcut=discard-selected]")?.click();
        return;
      }
      const index = currentIndex(rows);
      if (index >= 0 && (action === "selectNext" || action === "selectPrevious")) {
        // Selects this row and the one moved to, and never unselects: going over a row again changes nothing.
        const to = moveIndex(index, rows.length, action === "selectNext" ? "next" : "previous");
        for (const row of [rows[index], rows[to]]) {
          const box = row.querySelector<HTMLInputElement>("[data-shortcut=select]");
          if (box && !box.checked) {
            box.click();
          }
        }
        focusRow(rows, to);
        return;
      }
      if (action === "next" || action === "previous") {
        // The row moved to last is gone (discarded, or read in the unread view): start from its place.
        const from = index >= 0 ? index : last.current.index < 0 ? -1 : action === "next" ? last.current.index - 1 : last.current.index;
        focusRow(rows, moveIndex(Math.min(from, rows.length - 1), rows.length, action));
        return;
      }
      if (index < 0) {
        // No item chosen yet: show the first one rather than act on a row the member did not pick.
        focusRow(rows, 0);
        return;
      }
      if (action === "selectNext" || action === "selectPrevious") {
        return;
      }
      const control = {
        open: "[data-item-title-link]",
        keep: "[data-shortcut=keep]",
        discard: "[data-shortcut=discard]",
        toggleRead: "[data-shortcut=read]",
        select: "[data-shortcut=select]",
      }[action];
      rows[index].querySelector<HTMLElement>(control)?.click();
    }

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [enabled]);

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => dialogRef.current?.showModal()}
        className={`${textButton} max-sm:hidden`}
      >
        {t("button")}
      </button>
      {/* A modal dialog: the page behind is inert, and Escape closes it, giving the focus back to the opener. */}
      <dialog
        ref={dialogRef}
        aria-labelledby="shortcuts-title"
        onKeyDown={trapFocus}
        className="m-auto w-[min(32rem,calc(100%-2rem))] rounded-lg border-[1.5px] border-line-strong bg-paper p-6 text-ink backdrop:bg-ink/50"
      >
        <h2 id="shortcuts-title" className="mt-0 mb-2 text-[1.75rem]">
          {t("title")}
        </h2>
        <p className="mt-0 mb-4 text-[0.9375rem] text-muted">{t("intro")}</p>
        <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-5 gap-y-2 text-[0.9375rem]">
          {SHORTCUTS.map(({ action, keys }) => (
            <div key={action} className="contents">
              <dt className="flex gap-1.5 whitespace-nowrap">
                {keys.map((key, index) => (
                  <span key={key} className="inline-flex items-center gap-1.5">
                    {index > 0 ? <span className="text-muted">{t("or")}</span> : null}
                    <kbd className="inline-flex min-w-7 justify-center rounded border border-line-strong bg-surface px-1.5 font-sans text-sm font-bold">
                      {key === "Enter" ? t("enter") : /^[A-Z]$/.test(key) ? t("shifted", { key }) : key}
                    </kbd>
                  </span>
                ))}
              </dt>
              <dd className="m-0">{t(`actions.${action}`)}</dd>
            </div>
          ))}
        </dl>
        <label className="mt-5 flex items-center gap-2.5 font-bold">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(event) => writeEnabled(event.target.checked)}
            className="size-5 accent-ink"
          />
          {t("enable")}
        </label>
        <p className="mt-1 mb-5 text-sm text-muted">{t("enableHint")}</p>
        <form method="dialog" className="m-0 flex justify-end">
          <button type="submit" className={button}>
            {t("close")}
          </button>
        </form>
      </dialog>
    </>
  );
}
