import { ARTICLE_SLUG_MAX_LENGTH } from "./fields";

/*
 * The slug of an article is the last part of its public address, such as `/fr/packs/salesforce/articles/
 * agentforce-en-production`. It follows the rules of the pack ids: lower-case letters and digits in words
 * joined by single hyphens. It is unique within a pack.
 */

const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** The slug of an article whose title has no letter or digit to make one from. */
export const FALLBACK_SLUG = "article";

/** Cuts a slug to `max` characters without leaving a hyphen at its end. */
function cut(slug: string, max: number): string {
  return slug.slice(0, max).replace(/-+$/, "");
}

/** A slug made from a title: accents dropped, every run of other characters turned into one hyphen. */
export function slugify(title: string): string {
  const words = title
    .toLowerCase()
    // Ligatures and the sharp s do not decompose into ASCII letters.
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .replace(/ß/g, "ss")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cut(words, ARTICLE_SLUG_MAX_LENGTH) || FALLBACK_SLUG;
}

/** A slug as typed in a form or an address, or null when it does not follow the rules. */
export function parseArticleSlug(value: unknown): string | null {
  return typeof value === "string" && value.length <= ARTICLE_SLUG_MAX_LENGTH && SLUG_PATTERN.test(value) ? value : null;
}

/** `slug` with `-n` at its end, cut so that the whole stays within the limit; the slug itself for n = 1. */
export function numberedSlug(slug: string, n: number): string {
  if (n <= 1) {
    return slug;
  }
  const suffix = `-${n}`;
  return `${cut(slug, ARTICLE_SLUG_MAX_LENGTH - suffix.length)}${suffix}`;
}

/** The first of `slug`, `slug-2`, `slug-3`… that is not in `taken`. */
export function freeSlug(slug: string, taken: ReadonlySet<string>): string {
  let n = 1;
  while (taken.has(numberedSlug(slug, n))) {
    n += 1;
  }
  return numberedSlug(slug, n);
}
