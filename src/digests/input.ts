import { z } from "zod";
import { parseItemId } from "@/inbox/params";
import {
  DIGEST_BODY_MAX_LENGTH,
  DIGEST_LANGS,
  DIGEST_TITLE_MAX_LENGTH,
  type DigestErrorCode,
  type DigestErrors,
  type DigestField,
  type DigestLang,
} from "./fields";

/** A validated digest form: the text, its language and the cited items in their new order. */
export type DigestInput = { title: string; body: string; lang: DigestLang; itemIds: number[] };

/** Raw values as the form gives them; anything that is not what the field expects is refused, never trusted. */
export type RawDigestInput = { title?: unknown; body?: unknown; lang?: unknown; items?: unknown };

export type DigestParseResult = { ok: true; digest: DigestInput } | { ok: false; errors: DigestErrors };

function single(value: unknown): string {
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === "string" ? first : "";
}

/** One of the interface languages, or null. */
export function parseDigestLang(value: unknown): DigestLang | null {
  return DIGEST_LANGS.find((lang) => lang === value) ?? null;
}

/** Textareas send `\r\n`: the body is stored with `\n` only, and its length counted that way. */
const body = z
  .string()
  .transform((value) => value.replace(/\r\n?/g, "\n").trim())
  .pipe(z.string().max(DIGEST_BODY_MAX_LENGTH, "too_long"));

/**
 * Validates a submitted digest. Publishing needs a body; a draft may be saved without one. The cited items come
 * as ids in their new order, duplicates dropped; that they belong to the digest is checked when saving.
 */
export function parseDigest(raw: RawDigestInput, publish: boolean): DigestParseResult {
  const ids = (Array.isArray(raw.items) ? raw.items : raw.items === undefined ? [] : [raw.items]).map(parseItemId);
  const result = z
    .object({
      title: z.string().trim().min(1, "required").max(DIGEST_TITLE_MAX_LENGTH, "too_long"),
      body: publish ? body.pipe(z.string().min(1, "required")) : body,
      lang: z.enum(DIGEST_LANGS, "invalid"),
      items: z.array(z.number("invalid")),
    })
    .safeParse({ title: single(raw.title), body: single(raw.body), lang: single(raw.lang), items: ids });

  if (!result.success) {
    const errors: DigestErrors = {};
    for (const issue of result.error.issues) {
      const field = issue.path[0] as DigestField;
      errors[field] ??= issue.message as DigestErrorCode;
    }
    return { ok: false, errors };
  }
  const { title, body: text, lang, items } = result.data;
  return { ok: true, digest: { title, body: text, lang, itemIds: [...new Set(items)] } };
}

/** The raw digest of a submitted form. */
export function readDigestForm(formData: FormData): RawDigestInput {
  return {
    title: formData.get("title") ?? undefined,
    body: formData.get("body") ?? undefined,
    lang: formData.get("lang") ?? undefined,
    items: formData.getAll("items"),
  };
}
