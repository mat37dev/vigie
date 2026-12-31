import { describe, expect, it } from "vitest";
import { addClosedKey, batchDiscardIndex, focusTarget, parseClosedKeys, undoBarView, undoKey } from "@/inbox/undo";

const AT = new Date("2026-12-11T10:00:00Z");

describe("undoKey", () => {
  it("differs for another kind, another id or another moment", () => {
    const base = undoKey({ kind: "discard", id: 3, at: AT });
    expect(undoKey({ kind: "read", id: 3, at: AT })).not.toBe(base);
    expect(undoKey({ kind: "discard", id: 4, at: AT })).not.toBe(base);
    expect(undoKey({ kind: "discard", id: 3, at: new Date(AT.getTime() + 1) })).not.toBe(base);
    expect(undoKey({ kind: "discard", id: 3, at: new Date(AT) })).toBe(base);
  });
});

describe("closed keys", () => {
  it("reads the keys of the cookie and ignores anything else", () => {
    expect(parseClosedKeys(undefined)).toEqual([]);
    expect(parseClosedKeys("discard-3-100.read-4-200")).toEqual(["discard-3-100", "read-4-200"]);
    expect(parseClosedKeys("discard-3-100.<script>.keep-1-2.read-x-2")).toEqual(["discard-3-100"]);
  });

  it("adds a key once and keeps only the latest ones", () => {
    expect(addClosedKey(undefined, "discard-1-1")).toBe("discard-1-1");
    expect(addClosedKey("discard-1-1.read-2-2", "discard-1-1")).toBe("read-2-2.discard-1-1");
    let value: string | undefined;
    for (let at = 1; at <= 10; at++) {
      value = addClosedKey(value, `discard-1-${at}`);
    }
    expect(parseClosedKeys(value)).toEqual([3, 4, 5, 6, 7, 8, 9, 10].map((at) => `discard-1-${at}`));
  });
});

describe("undoBarView", () => {
  const none = new Set<string>();
  const stale = (key: string, offerKey: string | null) => ({ result: { status: "stale", key } as const, offerKey });
  const done = (key: string, offerKey: string | null) => ({ result: { status: "done", key } as const, offerKey });

  it("offers the undo of the last action", () => {
    expect(undoBarView("a", null, none)).toEqual({ show: "offer", key: "a" });
  });

  it("shows nothing once the member closed the offer", () => {
    expect(undoBarView("a", null, new Set(["a"]))).toEqual({ show: "none" });
  });

  it("says there was nothing to undo, until the notice is closed", () => {
    expect(undoBarView(null, stale("a", null), none)).toEqual({ show: "stale", key: "a" });
    expect(undoBarView(null, stale("a", null), new Set(["a"]))).toEqual({ show: "none" });
  });

  it("keeps the notice over the older action the page offers next", () => {
    // Undoing "b" found nothing; the page now offers the discard before it, "a".
    expect(undoBarView("a", stale("b", "a"), none)).toEqual({ show: "stale", key: "b" });
    expect(undoBarView("a", stale("b", "a"), new Set(["b"]))).toEqual({ show: "offer", key: "a" });
  });

  it("offers a newer action over the notice", () => {
    expect(undoBarView("c", stale("b", "a"), none)).toEqual({ show: "offer", key: "c" });
    expect(undoBarView("c", stale("b", null), none)).toEqual({ show: "offer", key: "c" });
  });

  it("after an undo that worked, offers the action before it, never the one undone", () => {
    expect(undoBarView(null, done("b", null), none)).toEqual({ show: "none" });
    expect(undoBarView("b", done("b", "b"), none)).toEqual({ show: "none" });
    expect(undoBarView("a", done("b", "a"), none)).toEqual({ show: "offer", key: "a" });
  });
});

describe("focusTarget", () => {
  it("after a discard, goes to the row now at the same place, else the last row", () => {
    expect(focusTarget({ after: "discard", index: 1 }, [10, 12, 13])).toEqual({ row: 12 });
    expect(focusTarget({ after: "discard", index: 3 }, [10, 12, 13])).toEqual({ row: 13 });
  });

  it("after the last item is discarded, goes to the undo button", () => {
    expect(focusTarget({ after: "discard", index: 0 }, [])).toBe("undo");
  });

  it("after an undo, goes to the item brought back, else the first row", () => {
    expect(focusTarget({ after: "undo", itemId: 12 }, [10, 12])).toEqual({ row: 12 });
    expect(focusTarget({ after: "undo", itemId: 99 }, [10, 12])).toEqual({ row: 10 });
    expect(focusTarget({ after: "undo", itemId: null }, [10, 12])).toEqual({ row: 10 });
    expect(focusTarget({ after: "undo", itemId: 12 }, [])).toBeNull();
  });

  it("after a change that keeps the row, stays on it, or on the one at its place when it left the view", () => {
    expect(focusTarget({ after: "row", itemId: 12, index: 1 }, [10, 12, 13])).toEqual({ row: 12 });
    expect(focusTarget({ after: "row", itemId: 12, index: 1 }, [10, 13])).toEqual({ row: 13 });
    expect(focusTarget({ after: "row", itemId: 12, index: 0 }, [])).toBeNull();
  });
});

describe("batchDiscardIndex", () => {
  const rows = [10, 11, 12, 13, 14];

  it("aims for the place of the first row that goes", () => {
    expect(batchDiscardIndex(rows, new Set([11, 13]), null)).toBe(1);
    expect(batchDiscardIndex(rows, new Set([10, 11, 12, 13, 14]), null)).toBe(0);
  });

  it("counts only the rows that stay before the row acted from", () => {
    expect(batchDiscardIndex(rows, new Set([10, 12, 13]), 13)).toBe(1);
    expect(batchDiscardIndex(rows, new Set([13]), 13)).toBe(3);
  });

  it("falls back to the first row that goes, then to the top", () => {
    expect(batchDiscardIndex(rows, new Set([12]), 99)).toBe(2);
    expect(batchDiscardIndex(rows, new Set([99]), null)).toBe(0);
  });
});
