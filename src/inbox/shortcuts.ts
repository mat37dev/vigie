/*
 * The keyboard shortcuts of the inbox, as a pure function: a key, where it was pressed and the state of the
 * page give the action to run, or nothing. The client component only wires it to the page.
 */

export type ShortcutAction = "next" | "previous" | "open" | "discard" | "keep" | "toggleRead" | "undo" | "help";

/** The shortcuts in the order the help lists them, with the keys that run each. */
export const SHORTCUTS: ReadonlyArray<{ action: ShortcutAction; keys: readonly string[] }> = [
  { action: "next", keys: ["j"] },
  { action: "previous", keys: ["k"] },
  { action: "open", keys: ["o", "Enter"] },
  { action: "keep", keys: ["g"] },
  { action: "discard", keys: ["x"] },
  { action: "toggleRead", keys: ["m"] },
  { action: "undo", keys: ["u"] },
  { action: "help", keys: ["?"] },
];

/** What matters of a key press. */
export type ShortcutKey = { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean };

/** What matters of the element the key was pressed on. */
export type ShortcutTarget = {
  tagName: string;
  isContentEditable?: boolean;
  /** Whether the element is an item row of the list, which Enter opens. */
  isItemRow?: boolean;
};

export type ShortcutState = {
  /** The member has not turned the shortcuts off. */
  enabled: boolean;
  /** The help is open: it handles its own keys (Escape closes it). */
  helpOpen: boolean;
  /** An undo bar is shown. */
  undoShown: boolean;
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
  u: "undo",
  "?": "help",
};

/** The actions that work on an item, so only when the page lists one. */
const ITEM_ACTIONS = new Set<ShortcutAction>(["next", "previous", "open", "keep", "discard", "toggleRead"]);

/**
 * The action of a key press, or null to let the browser have it. Nothing runs while the member types in a
 * field, with Ctrl, Cmd or Alt held (those belong to the browser and the system), while the help is open, or
 * once the shortcuts are turned off. Enter only opens the item when the row itself has the focus: on a link or
 * a button it keeps its usual meaning. Shift is allowed, since `?` needs it on most keyboards.
 */
export function shortcutAction(press: ShortcutKey, target: ShortcutTarget, state: ShortcutState): ShortcutAction | null {
  if (!state.enabled || state.helpOpen || press.ctrlKey || press.metaKey || press.altKey) {
    return null;
  }
  if (TYPING_TAGS.has(target.tagName.toUpperCase()) || target.isContentEditable) {
    return null;
  }
  const action = press.key === "Enter" ? (target.isItemRow ? "open" : null) : (BY_KEY[press.key] ?? null);
  if (action === null) {
    return null;
  }
  if (action === "undo" && !state.undoShown) {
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
