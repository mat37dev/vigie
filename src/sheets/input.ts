import { z } from "zod";
import { IMPACTS, SHEET_LANGS, type Impact, type SheetLang } from "@/db/schema";
import { safeHttpUrl } from "@/inbox/params";

export const SUMMARY_MAX_LENGTH = 500;
export const SUMMARY_MAX_LINES = 3;
export const IMPACT_NOTE_MAX_LENGTH = 200;
export const MAX_TAGS = 10;
export const TAG_MAX_LENGTH = 40;
export const MAX_LINKS = 5;
export const LINK_MAX_LENGTH = 2048;

/** The six criteria of the reliability grid, in the order of the school's grid. */
export const CRITERIA = ["authorIdentity", "intention", "freshness", "evidence", "crossChecked", "relevance"] as const;
export type Criterion = (typeof CRITERIA)[number];

/** A validated sheet, as stored: the author and the dates are added by the command. */
export type SheetInput = {
  summary: string;
  summaryLang: SheetLang;
  impact: Impact;
  impactNote: string;
  axis: string;
  tags: string[];
  links: string[];
} & Record<Criterion, boolean>;

/** The fields a form submits. The criteria are checkboxes, so they never carry an error. */
export type SheetField = keyof SheetInput;

/**
 * Raw values as a form gives them: a string, a list of strings for a repeated field, or nothing for an
 * empty field or an unticked checkbox. Anything else is treated as a wrong value, never trusted.
 */
export type RawSheetInput = Partial<Record<SheetField, unknown>>;

/** Why a field was refused, one code per field, so a form can show it next to the field. */
export type SheetErrorCode =
  | "required"
  | "too_long"
  | "too_many_lines"
  | "invalid"
  | "unknown_axis"
  | "too_many"
  | "unsafe";

export type SheetErrors = Partial<Record<SheetField, SheetErrorCode>>;

export type SheetParseResult = { ok: true; sheet: SheetInput } | { ok: false; errors: SheetErrors };

/** Number of criteria met, from 0 to 6. */
export function sheetScore(criteria: Record<Criterion, boolean>): number {
  return CRITERIA.filter((criterion) => criteria[criterion] === true).length;
}

const slug = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** A single text value: a repeated field keeps its first value, anything that is not a string is empty. */
function single(value: unknown): string {
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === "string" ? first : "";
}

/**
 * The entries of a list field. The form may send one value per entry or a single text field, so each string
 * is also split on `separator`; blank entries are dropped. A value that is not a string is passed on as it
 * is, for the schema to refuse.
 */
function entries(value: unknown, separator: RegExp): unknown[] {
  const values = Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
  return values.flatMap((entry) =>
    typeof entry === "string"
      ? entry
          .split(separator)
          .map((part) => part.trim())
          .filter((part) => part !== "")
      : [entry],
  );
}

/** A ticked checkbox sends a value (`on` by default); an unticked one sends nothing. */
function ticked(value: unknown): boolean {
  return Array.isArray(value) ? value.some((entry) => typeof entry === "string") : typeof value === "string";
}

/** Textareas send `\r\n`: lines are counted, and stored, with `\n` only. */
const summary = z
  .string()
  .transform((value) => value.replace(/\r\n?/g, "\n").trim())
  .pipe(
    z
      .string()
      .min(1, "required")
      .max(SUMMARY_MAX_LENGTH, "too_long")
      .refine((value) => value.split("\n").length <= SUMMARY_MAX_LINES, "too_many_lines"),
  );

const impactNote = z.string().trim().min(1, "required").max(IMPACT_NOTE_MAX_LENGTH, "too_long");

/** Lowercase slugs, like the ids of a pack; the case typed by the member does not matter. */
const tag = z
  .string("invalid")
  .transform((value) => value.toLowerCase())
  .pipe(z.string().max(TAG_MAX_LENGTH, "too_long").regex(slug, "invalid"));

/** Only http and https: a link is rendered as an anchor, where `javascript:` and the like would run. */
const link = z
  .string("unsafe")
  .max(LINK_MAX_LENGTH, "too_long")
  .refine((value) => safeHttpUrl(value) !== null, "unsafe");

// Duplicates are dropped before counting, so pasting the same link twice does not use up the limit.
const tags = z
  .array(tag)
  .transform((list) => [...new Set(list)])
  .pipe(z.array(z.string()).max(MAX_TAGS, "too_many"));

const links = z
  .array(link)
  .transform((list) => [...new Set(list)])
  .pipe(z.array(z.string()).max(MAX_LINKS, "too_many"));

function sheetSchema(axes: readonly string[]) {
  return z.object({
    summary,
    summaryLang: z.enum(SHEET_LANGS, "invalid"),
    impact: z.enum(IMPACTS, "invalid"),
    impactNote,
    axis: z.string().min(1, "required").refine((axis) => axes.includes(axis), "unknown_axis"),
    tags,
    links,
  });
}

/**
 * Validates a submitted sheet against the axes of the item's pack. Text is trimmed, tags are lowercased,
 * and tags and links are deduplicated before they are counted. On failure, each wrong field has one code:
 * the first rule it breaks.
 */
export function parseSheet(raw: RawSheetInput, axes: readonly string[]): SheetParseResult {
  const result = sheetSchema(axes).safeParse({
    summary: single(raw.summary),
    summaryLang: single(raw.summaryLang),
    impact: single(raw.impact),
    impactNote: single(raw.impactNote),
    axis: single(raw.axis),
    // Tags are words: commas and spaces both separate them. A URL holds no whitespace, so spaces and new
    // lines separate links, which lets a form use a single textarea.
    tags: entries(raw.tags, /[,\s]+/),
    links: entries(raw.links, /\s+/),
  });

  if (!result.success) {
    const errors: SheetErrors = {};
    for (const issue of result.error.issues) {
      const field = issue.path[0] as SheetField;
      errors[field] ??= issue.message as SheetErrorCode;
    }
    return { ok: false, errors };
  }

  const criteria = Object.fromEntries(CRITERIA.map((criterion) => [criterion, ticked(raw[criterion])])) as Record<
    Criterion,
    boolean
  >;
  return { ok: true, sheet: { ...result.data, ...criteria } };
}

/** The raw sheet of a submitted form, with the field names of `SheetInput`. */
export function readSheetForm(formData: FormData): RawSheetInput {
  const raw: RawSheetInput = {};
  for (const field of ["summary", "summaryLang", "impact", "impactNote", "axis", ...CRITERIA] as const) {
    raw[field] = formData.get(field) ?? undefined;
  }
  raw.tags = formData.getAll("tags");
  raw.links = formData.getAll("links");
  return raw;
}
