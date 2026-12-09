import { z } from "zod";
import { canonicalUrl, cleanExcerpt } from "@/collect/normalize";
import {
  LANG_CHOICES,
  type ManualErrorCode,
  type ManualErrors,
  type ManualField,
  type ManualFormValues,
  type ManualLang,
  MANUAL_FIELDS,
  SOURCE_LABEL_MAX_LENGTH,
  TITLE_MAX_LENGTH,
  URL_MAX_LENGTH,
} from "./fields";

/** A validated item to add: the URL is the address typed, its canonical form is computed when it is stored. */
export type ManualInput = {
  url: string;
  title: string;
  sourceLabel: string;
  lang: ManualLang;
  pack: string;
  /** One of the pack's axis ids, or null to let the pack keywords place the item. */
  axis: string | null;
};

/** Raw values as a form gives them; anything that is not a string is treated as empty. */
export type RawManualInput = Partial<Record<ManualField, unknown>>;

export type ManualParseResult = { ok: true; item: ManualInput } | { ok: false; errors: ManualErrors };

/** The packs an item can go to, with the ids of their axes. */
export type PackChoice = { id: string; axes: readonly string[] };

function single(value: unknown): string {
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === "string" ? first : "";
}

/**
 * Only http and https, like the collector: the address becomes a link, where `javascript:` and the like would
 * run, and it must have a canonical form to be compared with the stored items.
 */
const url = z
  .string()
  .trim()
  .min(1, "required")
  .max(URL_MAX_LENGTH, "too_long")
  .refine((value) => canonicalUrl(value) !== null, "unsafe");

/**
 * The title is cleaned like the titles of the feeds: tags dropped, entities decoded, white space collapsed.
 * One character more than the limit is enough to tell a title that is too long.
 */
const title = z
  .string()
  .transform((value) => cleanExcerpt(value, TITLE_MAX_LENGTH + 1))
  .pipe(z.string().min(1, "required").max(TITLE_MAX_LENGTH, "too_long"));

const sourceLabel = z
  .string()
  .transform((value) => value.replace(/\s+/g, " ").trim())
  .pipe(z.string().min(1, "required").max(SOURCE_LABEL_MAX_LENGTH, "too_long"));

/** Validates the URL alone, for the button that fills the title from the page. */
export function parseManualUrl(raw: unknown): { ok: true; url: string } | { ok: false; code: ManualErrorCode } {
  const result = url.safeParse(single(raw));
  return result.success ? { ok: true, url: result.data } : { ok: false, code: result.error.issues[0].message as ManualErrorCode };
}

/**
 * Validates an item to add against the known packs and the axes of the chosen one. On failure, each wrong
 * field has one code: the first rule it breaks. The axis is only checked once the pack is known.
 */
export function parseManualItem(raw: RawManualInput, packs: readonly PackChoice[]): ManualParseResult {
  const pack = packs.find((candidate) => candidate.id === single(raw.pack));
  const schema = z.object({
    url,
    title,
    sourceLabel,
    lang: z.enum(LANG_CHOICES, "invalid"),
    pack: z.string().refine(() => pack !== undefined, "invalid"),
    axis: z
      .string()
      .refine((axis) => axis === "" || pack === undefined || pack.axes.includes(axis), "unknown_axis")
      .transform((axis) => (axis === "" ? null : axis)),
  });
  const result = schema.safeParse(Object.fromEntries(MANUAL_FIELDS.map((field) => [field, single(raw[field])])));
  if (!result.success) {
    const errors: ManualErrors = {};
    for (const issue of result.error.issues) {
      const field = issue.path[0] as ManualField;
      errors[field] ??= issue.message as ManualErrorCode;
    }
    return { ok: false, errors };
  }
  return { ok: true, item: result.data };
}

/** The raw values of a submitted form. */
export function readManualForm(formData: FormData): RawManualInput {
  return Object.fromEntries(MANUAL_FIELDS.map((field) => [field, formData.get(field) ?? undefined]));
}

/** The values a form submitted, sent back so that nothing typed is lost. */
export function manualFormFromData(formData: FormData): ManualFormValues {
  return Object.fromEntries(
    MANUAL_FIELDS.map((field) => {
      const value = formData.get(field);
      return [field, typeof value === "string" ? value : ""];
    }),
  ) as ManualFormValues;
}
