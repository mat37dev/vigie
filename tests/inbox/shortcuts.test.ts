import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextIntlClientProvider } from "next-intl";
import { type ComponentProps, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InboxShortcuts, trapFocus } from "@/components/inbox-shortcuts";
import { ItemRow } from "@/components/item-row";
import { moveIndex, reasonOfKey, SHORTCUTS, type ShortcutState, shortcutAction } from "@/inbox/shortcuts";

const READY: ShortcutState = { enabled: true, dialogOpen: false, undoShown: false, reasonAsked: false, hasSelection: false, hasItems: true };
const BODY = { tagName: "BODY" };
const ROW = { tagName: "LI", isItemRow: true };

describe("shortcutAction", () => {
  it("maps each key to its action", () => {
    const actions = ["j", "k", "o", "g", "x", "m", "?"].map((key) => shortcutAction({ key }, BODY, READY));
    expect(actions).toEqual(["next", "previous", "open", "keep", "discard", "toggleRead", "help"]);
    expect(shortcutAction({ key: "u" }, BODY, { ...READY, undoShown: true })).toBe("undo");
  });

  it("allows Shift, which ? needs, and works from a link or a button of a row", () => {
    expect(shortcutAction({ key: "?" }, BODY, READY)).toBe("help");
    expect(shortcutAction({ key: "x" }, { tagName: "BUTTON" }, READY)).toBe("discard");
    expect(shortcutAction({ key: "j" }, { tagName: "A" }, READY)).toBe("next");
  });

  it("opens with Enter only when the row itself has the focus", () => {
    expect(shortcutAction({ key: "Enter" }, ROW, READY)).toBe("open");
    expect(shortcutAction({ key: "Enter" }, { tagName: "A" }, READY)).toBeNull();
    expect(shortcutAction({ key: "Enter" }, { tagName: "BUTTON" }, READY)).toBeNull();
    expect(shortcutAction({ key: "Enter" }, BODY, READY)).toBeNull();
  });

  it("is ignored while typing in a field", () => {
    for (const tagName of ["INPUT", "TEXTAREA", "SELECT", "input"]) {
      expect(shortcutAction({ key: "j" }, { tagName }, READY), tagName).toBeNull();
    }
    expect(shortcutAction({ key: "x" }, { tagName: "DIV", isContentEditable: true }, READY)).toBeNull();
    expect(shortcutAction({ key: "?" }, { tagName: "INPUT" }, READY)).toBeNull();
  });

  it("is ignored with Ctrl, Cmd or Alt held", () => {
    expect(shortcutAction({ key: "x", ctrlKey: true }, BODY, READY)).toBeNull();
    expect(shortcutAction({ key: "k", metaKey: true }, BODY, READY)).toBeNull();
    expect(shortcutAction({ key: "j", altKey: true }, BODY, READY)).toBeNull();
  });

  it("does nothing once turned off, or while a dialog is open", () => {
    expect(shortcutAction({ key: "j" }, BODY, { ...READY, enabled: false })).toBeNull();
    expect(shortcutAction({ key: "?" }, BODY, { ...READY, enabled: false })).toBeNull();
    expect(shortcutAction({ key: "j" }, BODY, { ...READY, dialogOpen: true })).toBeNull();
  });

  it("only undoes when the bar is shown, and only acts on items when there are some", () => {
    expect(shortcutAction({ key: "u" }, BODY, READY)).toBeNull();
    const empty = { ...READY, hasItems: false };
    for (const key of ["j", "k", "o", "g", "x", "m", "s"]) {
      expect(shortcutAction({ key }, BODY, empty), key).toBeNull();
    }
    expect(shortcutAction({ key: "?" }, BODY, empty)).toBe("help");
    expect(shortcutAction({ key: "u" }, BODY, { ...empty, undoShown: true })).toBe("undo");
  });

  it("selects with s, extends with Shift and j or k, and discards the selection with Shift and x", () => {
    expect(shortcutAction({ key: "s" }, BODY, READY)).toBe("select");
    expect(shortcutAction({ key: "J", shiftKey: true }, ROW, READY)).toBe("selectNext");
    expect(shortcutAction({ key: "K", shiftKey: true }, ROW, READY)).toBe("selectPrevious");
    expect(shortcutAction({ key: "X", shiftKey: true }, ROW, READY)).toBeNull();
    expect(shortcutAction({ key: "X", shiftKey: true }, ROW, { ...READY, hasSelection: true })).toBe("discardSelected");
    expect(shortcutAction({ key: "J", shiftKey: true }, ROW, { ...READY, hasItems: false })).toBeNull();
  });

  it("gives a reason with 1 to 4, only once a discard was made", () => {
    const asked = { ...READY, reasonAsked: true };
    expect(["1", "2", "3", "4", "5", "0"].map((key) => reasonOfKey({ key }))).toEqual([
      "off-topic",
      "redundant",
      "shallow",
      "outdated",
      null,
      null,
    ]);
    expect(shortcutAction({ key: "1" }, BODY, asked)).toBe("reason");
    expect(shortcutAction({ key: "1" }, BODY, { ...asked, hasItems: false })).toBe("reason");
    expect(shortcutAction({ key: "1" }, BODY, READY)).toBeNull();
    expect(shortcutAction({ key: "5" }, BODY, asked)).toBeNull();
    expect(shortcutAction({ key: "1", repeat: true }, BODY, asked)).toBeNull();
    expect(shortcutAction({ key: "1", ctrlKey: true }, BODY, asked)).toBeNull();
    expect(shortcutAction({ key: "1" }, { tagName: "INPUT", inputType: "search" }, asked)).toBeNull();
    // Discarding stays one key, whether or not the bar asks.
    expect(shortcutAction({ key: "x" }, BODY, asked)).toBe("discard");
  });

  it("reads the digits of a French keyboard with and without Shift, and nothing from the symbols of an English one", () => {
    expect(reasonOfKey({ key: "&", code: "Digit1" })).toBe("off-topic");
    expect(reasonOfKey({ key: "é", code: "Digit2" })).toBe("redundant");
    expect(reasonOfKey({ key: "1", code: "Digit1", shiftKey: true })).toBe("off-topic");
    expect(reasonOfKey({ key: "4", code: "Numpad4" })).toBe("outdated");
    expect(reasonOfKey({ key: "!", code: "Digit1", shiftKey: true })).toBeNull();
    expect(reasonOfKey({ key: "x", code: "KeyX" })).toBeNull();
  });

  it("ignores the capitals of Caps Lock, typed without Shift", () => {
    for (const key of ["J", "K", "X", "S"]) {
      expect(shortcutAction({ key }, ROW, { ...READY, hasSelection: true }), key).toBeNull();
    }
  });

  it("works from the box of an item, where nothing is typed, but not from any other field", () => {
    const box = { tagName: "INPUT", inputType: "checkbox" };
    expect(shortcutAction({ key: "j" }, box, READY)).toBe("next");
    expect(shortcutAction({ key: "J", shiftKey: true }, box, READY)).toBe("selectNext");
    for (const target of [{ tagName: "INPUT", inputType: "search" }, { tagName: "INPUT", inputType: "text" }, { tagName: "TEXTAREA" }]) {
      for (const key of ["s", "J", "K", "X"]) {
        const press = { key, shiftKey: key !== "s" };
        expect(shortcutAction(press, target, { ...READY, hasSelection: true }), key).toBeNull();
      }
    }
  });

  it("ignores any other key", () => {
    for (const key of ["a", " ", "Escape", "ArrowDown", "Tab"]) {
      expect(shortcutAction({ key }, BODY, READY), key).toBeNull();
    }
  });
});

describe("moveIndex", () => {
  it("starts at the first or the last row, then moves by one within the list", () => {
    expect(moveIndex(-1, 3, "next")).toBe(0);
    expect(moveIndex(-1, 3, "previous")).toBe(2);
    expect(moveIndex(0, 3, "next")).toBe(1);
    expect(moveIndex(2, 3, "next")).toBe(2);
    expect(moveIndex(0, 3, "previous")).toBe(0);
    expect(moveIndex(-1, 0, "next")).toBe(-1);
  });
});

describe("InboxShortcuts", () => {
  const messages = JSON.parse(readFileSync(join(process.cwd(), "messages", "en.json"), "utf8"));
  const markup = renderToStaticMarkup(
    createElement(
      NextIntlClientProvider,
      { locale: "en", messages, timeZone: "Europe/Paris" } as ComponentProps<typeof NextIntlClientProvider>,
      createElement(InboxShortcuts),
    ),
  );

  it("has a visible button that opens the help as a dialog", () => {
    expect(markup).toMatch(/<button type="button" aria-haspopup="dialog"[^>]*>Keyboard shortcuts<\/button>/);
  });

  it("renders the help as a closed dialog named by its heading", () => {
    expect(markup).toMatch(/<dialog aria-labelledby="shortcuts-title"/);
    expect(markup).not.toMatch(/<dialog[^>]* open/);
    expect(markup).toContain('<h2 id="shortcuts-title"');
  });

  it("lists every shortcut with its keys", () => {
    for (const { keys } of SHORTCUTS) {
      for (const key of keys) {
        expect(markup).toContain(/^[A-Z]$/.test(key) ? `>Shift + ${key}</kbd>` : `>${key}</kbd>`);
      }
    }
    expect(markup.match(/<dt/g)).toHaveLength(SHORTCUTS.length);
    expect(markup).toContain("<dd");
    expect(markup).toContain("Next item");
    expect(markup).toContain("Undo, when the bar offers it");
  });

  it("offers a labelled setting, on by default, and a close button", () => {
    expect(markup).toMatch(/<label[^>]*><input type="checkbox"[^>]* checked=""[^>]*\/>Use keyboard shortcuts<\/label>/);
    expect(markup).toMatch(/<form [^>]*method="dialog"[^>]*><button type="submit"[^>]*>Close<\/button><\/form>/);
  });
});

describe("ItemRow with an item id", () => {
  const markup = renderToStaticMarkup(
    createElement(ItemRow, {
      title: "A post",
      url: "https://example.com/post",
      sourceName: "Feed",
      dateLabel: "8 Dec 2026",
      excerpt: "",
      axes: [],
      read: false,
      unreadLabel: "Unread:",
      itemId: 42,
    }),
  );

  it("can take the focus, out of the tab order, and is named by its title", () => {
    expect(markup).toMatch(/<li [^>]*data-item-row="42"/);
    expect(markup).toMatch(/<li [^>]*tabindex="-1"/);
    expect(markup).toMatch(/<li [^>]*aria-labelledby="item-title-42"/);
    expect(markup).toContain('<h2 id="item-title-42"');
    expect(markup).toContain("data-item-title-link");
  });

  it("is a plain row without an id", () => {
    const plain = renderToStaticMarkup(
      createElement(ItemRow, {
        title: "A post",
        url: "https://example.com/post",
        sourceName: "Feed",
        dateLabel: "8 Dec 2026",
        excerpt: "",
        axes: [],
        read: true,
        unreadLabel: "Unread:",
      }),
    );
    expect(plain).not.toContain("data-item-row");
    expect(plain).not.toContain("tabindex");
  });
});

describe("trapFocus", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** A Tab press inside a dialog holding three controls, with the focus on one of them. */
  function press(focused: number, shiftKey = false, key = "Tab") {
    const controls = [0, 1, 2].map((index) => ({ index, focus: vi.fn() }));
    vi.stubGlobal("document", { activeElement: controls[focused] });
    const event = { key, shiftKey, preventDefault: vi.fn(), currentTarget: { querySelectorAll: () => controls } };
    trapFocus(event as unknown as Parameters<typeof trapFocus>[0]);
    return { controls, event };
  }

  it("goes from the last control back to the first, and from the first to the last with Shift", () => {
    const forward = press(2);
    expect(forward.controls[0].focus).toHaveBeenCalled();
    expect(forward.event.preventDefault).toHaveBeenCalled();
    const backward = press(0, true);
    expect(backward.controls[2].focus).toHaveBeenCalled();
  });

  it("leaves Tab alone in between, and any other key", () => {
    expect(press(1).event.preventDefault).not.toHaveBeenCalled();
    expect(press(2, false, "Escape").event.preventDefault).not.toHaveBeenCalled();
  });
});
