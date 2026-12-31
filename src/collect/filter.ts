import type { PackConfig } from "@/packs/schema";

/** `terms`: the pack terms found in the text, as the pack writes them, in its order. */
export type FilterResult = { passes: boolean; axes: string[]; terms: string[] };

/**
 * Lower-case, strip accents, turn typographic apostrophes and backticks into a straight apostrophe, and
 * collapse every whitespace run (no-break spaces included) to one space. Hyphens are kept: `compileTerm` lets
 * them match spaces. The search of the inbox folds the words typed the same way, and its SQL does the same.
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

// The hyphen, its two typographic forms (U+2010 and the no-break U+2011) and the en dash. The em dash is
// punctuation: it separates words, spaces around it or not.
const HYPHENS = "\\-\\u2010\\u2011\\u2013";
/** A hyphen that joins two words, with no space or other hyphen beside it. */
const JOINING_HYPHEN = new RegExp(`(?<=[^\\s${HYPHENS}])[${HYPHENS}](?=[^\\s${HYPHENS}])`, "gu");

/**
 * The folded form of a term, the same for two terms that match the same texts: a hyphen that joins two words is
 * a space. The space of `ai *` goes, as the term means `ai*`; the one of `ai-*` stays, as it stands for a hyphen.
 */
export function termKey(term: string): string {
  return fold(term).trim().replace(/ \*$/, "*").replace(JOINING_HYPHEN, " ");
}

/**
 * Build a matcher for one term, to test on a folded text. A match starts and ends at a word boundary, meaning
 * the start or end of the text or a character that is not a letter or a digit. Two words of the term are
 * separated by one space or one hyphen in the text, whichever the term is written with. A trailing `*` lifts the
 * end boundary, so the term matches the beginning of a word. Returns null for terms that are empty once trimmed.
 */
export function compileTerm(term: string): RegExp | null {
  const key = termKey(term);
  const prefix = key.endsWith("*");
  const stem = prefix ? key.slice(0, -1) : key;
  if (stem === "") return null;
  const words = stem.split(" ").map(escapeRegExp).join(`[ ${HYPHENS}]`);
  const end = prefix ? "" : "(?![\\p{L}\\p{N}])";
  return new RegExp(`(?<![\\p{L}\\p{N}])${words}${end}`, "u");
}

function matches(term: string, haystack: string): boolean {
  return compileTerm(term)?.test(haystack) ?? false;
}

function matchesAny(terms: string[], haystack: string): boolean {
  return terms.some((term) => matches(term, haystack));
}

/** The terms found in the text. A term written in two ways that match the same texts is listed once, the first one. */
function matchingTerms(terms: string[], haystack: string): string[] {
  const found = new Map<string, string>();
  for (const term of terms) {
    const key = termKey(term);
    if (!found.has(key) && matches(term, haystack)) found.set(key, term);
  }
  return [...found.values()];
}

/**
 * Decide whether an item belongs to the pack and which axes it touches. In `terms` mode the item passes when
 * one of the pack terms appears in its title or excerpt; in `all` mode it always does. An excluded term, of the
 * pack or of the source (`sourceExclude`), rejects the item in both modes, whatever else it matches. The axes and
 * the terms found are listed in pack order, whatever the mode and the exclusions.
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
  const terms = matchingTerms(pack.terms, haystack);
  const passes = !excluded && (mode === "all" || terms.length > 0);
  return { passes, axes, terms };
}
