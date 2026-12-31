import type { PackConfig } from "@/packs/schema";

export type FilterResult = { passes: boolean; axes: string[] };

/**
 * Lower-case, strip accents, turn typographic apostrophes and backticks into a straight apostrophe, and
 * collapse every whitespace run (no-break spaces included) to one space. The search of the inbox folds the
 * words typed the same way.
 */
export function fold(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[\u2018\u2019\u02bc`]/g, "'")
    .replace(/\s+/g, " ");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Build a matcher for one term. A match starts and ends at a word boundary, meaning the start or end of
 * the text or a character that is not a letter or a digit. A trailing `*` lifts the end boundary, so the
 * term matches the beginning of a word. Returns null for terms that are empty once trimmed.
 */
export function compileTerm(term: string): RegExp | null {
  let stem = fold(term).trim();
  const prefix = stem.endsWith("*");
  if (prefix) stem = stem.slice(0, -1).trim();
  if (stem === "") return null;
  const end = prefix ? "" : "(?![\\p{L}\\p{N}])";
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(stem)}${end}`, "u");
}

function matchesAny(terms: string[], haystack: string): boolean {
  return terms.some((term) => compileTerm(term)?.test(haystack) ?? false);
}

/**
 * Decide whether an item belongs to the pack and which axes it touches. In `terms` mode the item passes when
 * one of the pack terms appears in its title or excerpt; in `all` mode it always does. An excluded term, of the
 * pack or of the source (`sourceExclude`), rejects the item in both modes, whatever else it matches. Axes are
 * listed in pack order, whatever the mode and the exclusions.
 */
export function matchItem(
  text: { title: string; excerpt: string },
  pack: PackConfig,
  mode: "terms" | "all",
  sourceExclude: string[] = [],
): FilterResult {
  const haystack = fold(`${text.title}\n${text.excerpt}`);
  const axes = pack.axes
    .filter((axis) => matchesAny([...axis.keywords.fr, ...axis.keywords.en], haystack))
    .map((axis) => axis.id);
  const excluded = matchesAny([...(pack.exclude ?? []), ...sourceExclude], haystack);
  const passes = !excluded && (mode === "all" || matchesAny(pack.terms, haystack));
  return { passes, axes };
}
