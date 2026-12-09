import type { ItemSheet } from "@/db/schema";
import {
  CRITERIA,
  type Criterion,
  IMPACT_NOTE_MAX_LENGTH,
  LINK_MAX_LENGTH,
  MAX_LINKS,
  MAX_TAGS,
  type SheetErrorCode,
  SUMMARY_MAX_LENGTH,
  SUMMARY_MAX_LINES,
  TAG_MAX_LENGTH,
  type TextField,
} from "./fields";

/*
 * What the sheet form shows: the values of its controls, and the message for each error code. Like
 * `fields.ts`, it imports no value from the server side, so the form can load it in the browser.
 */

/**
 * The values of the form's controls, as typed: text for the text fields and the radio groups, a flag per
 * criterion. Tags and links are one field each, as the member writes them.
 */
export type SheetFormValues = Record<TextField, string> & Record<Criterion, boolean>;

/** An empty form; the summary language defaults to the interface language. */
export function emptySheetForm(summaryLang: string): SheetFormValues {
  return {
    summary: "",
    summaryLang,
    impact: "",
    impactNote: "",
    axis: "",
    tags: "",
    links: "",
    ...criteriaOf(() => false),
  };
}

type StoredSheet = Pick<
  ItemSheet,
  "summary" | "summaryLang" | "impact" | "impactNote" | "axis" | "tags" | "links" | Criterion
>;

/** The form filled from a stored sheet: tags separated by commas, one link per line. */
export function sheetFormFromSheet(sheet: StoredSheet): SheetFormValues {
  return {
    summary: sheet.summary,
    summaryLang: sheet.summaryLang,
    impact: sheet.impact,
    impactNote: sheet.impactNote,
    axis: sheet.axis,
    tags: sheet.tags.join(", "),
    links: sheet.links.join("\n"),
    ...criteriaOf((criterion) => sheet[criterion]),
  };
}

/** The values a form submitted, sent back with a refused sheet so that nothing typed is lost. */
export function sheetFormFromData(formData: FormData): SheetFormValues {
  const text = (name: string) => {
    const value = formData.get(name);
    return typeof value === "string" ? value : "";
  };
  return {
    summary: text("summary"),
    summaryLang: text("summaryLang"),
    impact: text("impact"),
    impactNote: text("impactNote"),
    axis: text("axis"),
    tags: text("tags"),
    links: text("links"),
    ...criteriaOf((criterion) => formData.has(criterion)),
  };
}

function criteriaOf(value: (criterion: Criterion) => boolean): Record<Criterion, boolean> {
  return Object.fromEntries(CRITERIA.map((criterion) => [criterion, value(criterion)])) as Record<Criterion, boolean>;
}

/** A message of the `Sheet` namespace, with the values its placeholders need. */
export type SheetMessage = { key: string; values?: { max: number } };

/**
 * The messages written for one field, by error code, with the limit they quote. Every code a field can get
 * from `parseSheet` is listed; any other pair falls back to the generic message of the code.
 */
const FIELD_MESSAGES: { [F in TextField]: Partial<Record<SheetErrorCode, number | null>> } = {
  summary: { required: null, too_long: SUMMARY_MAX_LENGTH, too_many_lines: SUMMARY_MAX_LINES },
  summaryLang: { invalid: null },
  impact: { invalid: null },
  impactNote: { required: null, too_long: IMPACT_NOTE_MAX_LENGTH },
  axis: { required: null, unknown_axis: null },
  tags: { invalid: null, too_long: TAG_MAX_LENGTH, too_many: MAX_TAGS },
  links: { unsafe: null, too_long: LINK_MAX_LENGTH, too_many: MAX_LINKS },
};

/** The translated message to show for an error code next to a field. */
export function sheetErrorMessage(field: TextField, code: SheetErrorCode): SheetMessage {
  const limit = FIELD_MESSAGES[field][code];
  if (limit === undefined) {
    return { key: `errors.generic.${code}` };
  }
  return limit === null ? { key: `errors.${field}.${code}` } : { key: `errors.${field}.${code}`, values: { max: limit } };
}
