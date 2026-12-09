import { z } from "zod";
import { REVIEW_NOTE_MAX_LENGTH, type ReviewErrorCode } from "./fields";

export type NoteParseResult = { ok: true; note: string } | { ok: false; code: ReviewErrorCode };

/** Textareas send `\r\n`: the note is measured, and stored, with `\n` only. An empty note is allowed. */
const note = z
  .string()
  .transform((value) => value.replace(/\r\n?/g, "\n").trim())
  .pipe(z.string().max(REVIEW_NOTE_MAX_LENGTH, "too_long"));

/**
 * Validates the optional note of a review request or answer. A repeated field keeps its first value, and
 * anything that is not a string counts as no note.
 */
export function parseReviewNote(raw: unknown): NoteParseResult {
  const first = Array.isArray(raw) ? raw[0] : raw;
  const result = note.safeParse(typeof first === "string" ? first : "");
  return result.success ? { ok: true, note: result.data } : { ok: false, code: result.error.issues[0].message as ReviewErrorCode };
}
