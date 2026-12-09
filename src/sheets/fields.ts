import type { Impact, SheetLang } from "@/db/schema";

/*
 * The fields of a qualification sheet and their limits. This module imports no value, so the form, which
 * runs in the browser, can use it without pulling the database schema or the validation library.
 */

export const SUMMARY_MAX_LENGTH = 500;
export const SUMMARY_MAX_LINES = 3;
export const IMPACT_NOTE_MAX_LENGTH = 200;
export const MAX_TAGS = 10;
export const TAG_MAX_LENGTH = 40;
/** A tag is a lowercase slug, like the ids of a pack. */
export const TAG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const MAX_LINKS = 5;
export const LINK_MAX_LENGTH = 2048;

/** The six criteria of the reliability grid, in the order of the school's grid. */
export const CRITERIA = ["authorIdentity", "intention", "freshness", "evidence", "crossChecked", "relevance"] as const;
export type Criterion = (typeof CRITERIA)[number];

/** The choices of the radio groups, in display order. They match `SHEET_LANGS` and `IMPACTS` of the schema. */
export const SUMMARY_LANG_CHOICES = ["fr", "en"] as const satisfies readonly SheetLang[];
export const IMPACT_CHOICES = ["low", "medium", "high"] as const satisfies readonly Impact[];

/** The fields that can be refused, in form order. The criteria are checkboxes, so they never carry an error. */
export const TEXT_FIELDS = ["summary", "summaryLang", "impact", "impactNote", "axis", "tags", "links"] as const;
export type TextField = (typeof TEXT_FIELDS)[number];

/** Why a field was refused, one code per field, so a form can show it next to the field. */
export const SHEET_ERROR_CODES = [
  "required",
  "too_long",
  "too_many_lines",
  "invalid",
  "unknown_axis",
  "too_many",
  "unsafe",
] as const;
export type SheetErrorCode = (typeof SHEET_ERROR_CODES)[number];

/** Number of criteria met, from 0 to 6. */
export function sheetScore(criteria: Record<Criterion, boolean>): number {
  return CRITERIA.filter((criterion) => criteria[criterion] === true).length;
}
