import { describe, expect, it } from "vitest";
import { REVIEW_NOTE_MAX_LENGTH } from "@/reviews/fields";
import { parseReviewNote } from "@/reviews/input";

describe("parseReviewNote", () => {
  it("trims the note and stores new lines as \\n", () => {
    expect(parseReviewNote("  Is the impact right?\r\nThe date too.\r ")).toEqual({
      ok: true,
      note: "Is the impact right?\nThe date too.",
    });
  });

  it("treats a missing or non-text note as no note", () => {
    for (const raw of [undefined, null, "", "   ", 42, { note: "x" }, []]) {
      expect(parseReviewNote(raw), JSON.stringify(raw)).toEqual({ ok: true, note: "" });
    }
  });

  it("keeps the first value of a repeated field", () => {
    expect(parseReviewNote(["First", "Second"])).toEqual({ ok: true, note: "First" });
  });

  it("refuses a note longer than the limit, counted after trimming", () => {
    expect(parseReviewNote("x".repeat(REVIEW_NOTE_MAX_LENGTH))).toEqual({ ok: true, note: "x".repeat(REVIEW_NOTE_MAX_LENGTH) });
    expect(parseReviewNote(` ${"x".repeat(REVIEW_NOTE_MAX_LENGTH)} `).ok).toBe(true);
    expect(parseReviewNote("x".repeat(REVIEW_NOTE_MAX_LENGTH + 1))).toEqual({ ok: false, code: "too_long" });
  });
});
