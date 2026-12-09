import { z } from "zod";
import { parseItemId } from "@/inbox/params";
import {
  ARTICLE_BODY_MAX_LENGTH,
  ARTICLE_LANGS,
  ARTICLE_MAX_ITEMS,
  ARTICLE_SLUG_MAX_LENGTH,
  ARTICLE_TITLE_MAX_LENGTH,
  type ArticleErrorCode,
  type ArticleErrors,
  type ArticleField,
  type ArticleLang,
} from "./fields";
import { parseArticleSlug, slugify } from "./slug";

/**
 * The slug a save asks for: one the member typed, one made from the title when the field was left empty
 * (`auto`, which may then take a number to be unique), or null to keep the current one.
 */
export type SlugChoice = { value: string; auto: boolean } | null;

/** A validated article form: the text, its address, its language and the cited items in their order. */
export type ArticleInput = { title: string; slug: SlugChoice; body: string; lang: ArticleLang; itemIds: number[] };

/** Raw values as the form gives them; anything that is not what the field expects is refused, never trusted. */
export type RawArticleInput = { title?: unknown; slug?: unknown; body?: unknown; lang?: unknown; items?: unknown };

export type ArticleParseResult = { ok: true; article: ArticleInput } | { ok: false; errors: ArticleErrors };

function single(value: unknown): string {
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === "string" ? first : "";
}

/** One of the interface languages, or null. */
export function parseArticleLang(value: unknown): ArticleLang | null {
  return ARTICLE_LANGS.find((lang) => lang === value) ?? null;
}

const title = z.string().trim().min(1, "required").max(ARTICLE_TITLE_MAX_LENGTH, "too_long");

/** Textareas send `\r\n`: the body is stored with `\n` only, and its length counted that way. */
const body = z
  .string()
  .transform((value) => value.replace(/\r\n?/g, "\n").trim())
  .pipe(z.string().max(ARTICLE_BODY_MAX_LENGTH, "too_long"));

/** A typed slug, trimmed: empty is accepted here and means "make it from the title". */
const slug = z
  .string()
  .trim()
  .max(ARTICLE_SLUG_MAX_LENGTH, "too_long")
  .refine((value) => value === "" || parseArticleSlug(value) !== null, "invalid");

function collectErrors(issues: readonly z.core.$ZodIssue[]): ArticleErrors {
  const errors: ArticleErrors = {};
  for (const issue of issues) {
    const field = issue.path[0] as ArticleField;
    errors[field] ??= issue.message as ArticleErrorCode;
  }
  return errors;
}

/**
 * Validates a submitted article. Publishing needs a body; a draft may be saved without one. The slug is read
 * only when the form sends one (a published article keeps its address, so its form has none). The cited items
 * come as ids in their order, duplicates dropped; whether they may be cited is checked when saving.
 */
export function parseArticle(raw: RawArticleInput, publish: boolean): ArticleParseResult {
  const ids = (Array.isArray(raw.items) ? raw.items : raw.items === undefined ? [] : [raw.items]).map(parseItemId);
  const result = z
    .object({
      title,
      slug: slug.optional(),
      body: publish ? body.pipe(z.string().min(1, "required")) : body,
      lang: z.enum(ARTICLE_LANGS, "invalid"),
      items: z.array(z.number("invalid")).transform((list) => [...new Set(list)]).pipe(z.array(z.number()).max(ARTICLE_MAX_ITEMS, "too_many")),
    })
    .safeParse({
      title: single(raw.title),
      slug: raw.slug === undefined || raw.slug === null ? undefined : single(raw.slug),
      body: single(raw.body),
      lang: single(raw.lang),
      items: ids,
    });

  if (!result.success) {
    return { ok: false, errors: collectErrors(result.error.issues) };
  }
  const data = result.data;
  const choice: SlugChoice =
    data.slug === undefined ? null : data.slug === "" ? { value: slugify(data.title), auto: true } : { value: data.slug, auto: false };
  return { ok: true, article: { title: data.title, slug: choice, body: data.body, lang: data.lang, itemIds: data.items } };
}

/** A new article as the list page starts it: a title and a language. */
export type NewArticleInput = { title: string; lang: ArticleLang };

export function parseNewArticle(raw: { title?: unknown; lang?: unknown }): { ok: true; article: NewArticleInput } | { ok: false; errors: ArticleErrors } {
  const result = z.object({ title, lang: z.enum(ARTICLE_LANGS, "invalid") }).safeParse({ title: single(raw.title), lang: single(raw.lang) });
  return result.success ? { ok: true, article: result.data } : { ok: false, errors: collectErrors(result.error.issues) };
}

/** The raw article of a submitted form. A missing slug field stays undefined: it means "keep the address". */
export function readArticleForm(formData: FormData): RawArticleInput {
  return {
    title: formData.get("title") ?? undefined,
    slug: formData.get("slug") ?? undefined,
    body: formData.get("body") ?? undefined,
    lang: formData.get("lang") ?? undefined,
    items: formData.getAll("items"),
  };
}
