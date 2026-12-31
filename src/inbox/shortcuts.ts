/*
 * The keyboard shortcuts of the inbox, as a pure function: a key, where it was pressed and the state of the
 * page give the action to run, or nothing. The client component only wires it to the page.
 */

import { DISCARD_REASONS, type DiscardReason } from "./reasons";

export type ShortcutAction =
  | "next"
  | "previous"
  | "open"
  | "discard"
  | "keep"
  | "toggleRead"
  | "select"
  | "selectNext"
  | "selectPrevious"
  | "discardSelected"
  | "reason"
  | "undo"
  | "help";

/** The shortcuts in the order the help lists them, with the keys that run each. A capital is typed with Shift. */
export const SHORTCUTS: ReadonlyArray<{ action: ShortcutAction; keys: readonly string[] }> = [
  { action: "next", keys: ["j"] },
  { action: "previous", keys: ["k"] },
  { action: "open", keys: ["o", "Enter"] },
  { action: "keep", keys: ["g"] },
  { action: "discard", keys: ["x"] },
  { action: "toggleRead", keys: ["m"] },
  { action: "select", keys: ["s"] },
  { action: "selectNext", keys: ["J"] },
  { action: "selectPrevious", keys: ["K"] },
  { action: "discardSelected", keys: ["X"] },
  { action: "reason", keys: DISCARD_REASONS.map((_, index) => String(index + 1)) },
  { action: "undo", keys: ["u"] },
  { action: "help", keys: ["?"] },
];

/** What matters of a key press. */
export type ShortcutKey = {
  key: string;
  /** The place of the key on the keyboard, such as `Digit1`. */
  code?: string;
  /** The key is held down. */
  repeat?: boolean;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
};

/** What matters of the element the key was pressed on. */
export type ShortcutTarget = {
  tagName: string;
  /** The type of an input, such as `checkbox`: nothing is typed in a box. */
  inputType?: string;
  isContentEditable?: boolean;
  /** Whether the element is an item row of the list, which Enter opens. */
  isItemRow?: boolean;
};

export type ShortcutState = {
  /** The member has not turned the shortcuts off. */
  enabled: boolean;
  /** A dialog is open, the help or a confirmation: it handles its own keys (Escape closes it). */
  dialogOpen: boolean;
  /** An undo bar is shown. */
  undoShown: boolean;
  /** The bar asks why a discard was made, or is about to: a discard was just sent. */
  reasonAsked: boolean;
  /** At least one item is selected. */
  hasSelection: boolean;
  /** The page lists at least one item. */
  hasItems: boolean;
};

const TYPING_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);

const BY_KEY: Record<string, ShortcutAction> = {
  j: "next",
  k: "previous",
  o: "open",
  g: "keep",
  x: "discard",
  m: "toggleRead",
  s: "select",
  u: "undo",
  "?": "help",
};

/** The keys typed with Shift. Caps Lock alone gives the same capitals: it must not discard a selection. */
const BY_SHIFTED_KEY: Record<string, ShortcutAction> = {
  J: "selectNext",
  K: "selectPrevious",
  X: "discardSelected",
};

/**
 * The reason a key gives, or null. The digits of the top row are read by their place: a French keyboard types them with
 * Shift, and `&` or `é` without. Elsewhere, such as on the number pad, the digit typed counts.
 */
export function reasonOfKey(press: ShortcutKey): DiscardReason | null {
  const digit = /^[1-9]$/.test(press.key) ? press.key : press.shiftKey ? undefined : /^Digit([1-9])$/.exec(press.code ?? "")?.[1];
  return digit === undefined ? null : (DISCARD_REASONS[Number(digit) - 1] ?? null);
}

/** The actions that work on an item, so only when the page lists one. */
const ITEM_ACTIONS = new Set<ShortcutAction>([
  "next",
  "previous",
  "open",
  "keep",
  "discard",
  "toggleRead",
  "select",
  "selectNext",
  "selectPrevious",
]);

/**
 * The action of a key press, or null to let the browser have it. Nothing runs while the member types in a
 * field, with Ctrl, Cmd or Alt held (those belong to the browser and the system), while a dialog is open, or
 * once the shortcuts are turned off. Enter only opens the item when the row itself has the focus: on a link or
 * a button it keeps its usual meaning. Shift is allowed, since `?` needs it on most keyboards.
 */
export function shortcutAction(press: ShortcutKey, target: ShortcutTarget, state: ShortcutState): ShortcutAction | null {
  if (!state.enabled || state.dialogOpen || press.ctrlKey || press.metaKey || press.altKey) {
    return null;
  }
  const typing = TYPING_TAGS.has(target.tagName.toUpperCase()) && target.inputType !== "checkbox";
  if (typing || target.isContentEditable) {
    return null;
  }
  if (reasonOfKey(press) !== null) {
    // Pressing the chosen reason again takes it back: a key held down would keep switching it.
    return state.reasonAsked && !press.repeat ? "reason" : null;
  }
  const action = press.key === "Enter" ? (target.isItemRow ? "open" : null) : (BY_KEY[press.key] ?? (press.shiftKey ? BY_SHIFTED_KEY[press.key] : null) ?? null);
  if (action === null) {
    return null;
  }
  if (action === "undo" && !state.undoShown) {
    return null;
  }
  if (action === "discardSelected" && !state.hasSelection) {
    return null;
  }
  if (ITEM_ACTIONS.has(action) && !state.hasItems) {
    return null;
  }
  return action;
}

/** The row to move to: the next or previous one from `current` (-1 when none has the focus yet), kept in range. */
export function moveIndex(current: number, count: number, action: "next" | "previous"): number {
  if (count === 0) {
    return -1;
  }
  if (current < 0) {
    return action === "next" ? 0 : count - 1;
  }
  return Math.min(count - 1, Math.max(0, current + (action === "next" ? 1 : -1)));
}

/** The localStorage key of the setting; the value "off" turns the shortcuts off. */
export const SHORTCUTS_STORAGE_KEY = "vigie.shortcuts";
