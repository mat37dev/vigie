import { compileTerm, fold, termKey } from "@/collect/filter";
import type { PackConfig } from "@/packs/schema";

/*
 * "What is rising": the words of the pack itself (its terms and axis keywords) that take a larger share of this
 * week's titles than of last week's. Counting only the pack's own vocabulary keeps empty words out; comparing
 * shares rather than counts keeps a word found in every title (the pack's own name) from rising when the volume
 * of the week grows.
 */

export const RISING_LIMIT = 5;
export const RISING_MIN_COUNT = 3;
/** Days of items a pack needs before its rising terms mean anything: this week and a full week before it. */
export const RISING_MIN_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

/** A term of the pack with the number of titles holding it this week and the week before. */
export type RisingTerm = { term: string; current: number; previous: number };

/**
 * The pack terms then the axis keywords (French then English), once each, compared as they match: without accents
 * or case, a hyphen like a space.
 */
export function packVocabulary(config: PackConfig): string[] {
  const seen = new Set<string>();
  const words: string[] = [];
  const all = [...config.terms, ...config.axes.flatMap((axis) => [...axis.keywords.fr, ...axis.keywords.en])];
  for (const word of all) {
    const key = termKey(word);
    if (key !== "" && !seen.has(key)) {
      seen.add(key);
      words.push(word);
    }
  }
  return words;
}

/** A pack term as a visitor reads it: a prefix term such as `spring '2*` ends with an ellipsis, "spring '2…". */
function shownTerm(word: string): string {
  const trimmed = word.trim();
  return trimmed.endsWith("*") ? `${trimmed.slice(0, -1).trim()}…` : trimmed;
}

/**
 * The terms whose share of titles rose from the week before `now` (the 7 days before it, excluded, to `now`
 * included) compared with the 7 days before that; at least `RISING_MIN_COUNT` titles this week. Ranked by rise of
 * share, then by count this week, then by name; `RISING_LIMIT` at most. A term is shown as written in the pack,
 * a prefix term with an ellipsis instead of its `*` (see `shownTerm`).
 */
export function risingTerms(
  titles: ReadonlyArray<{ title: string; collectedAt: Date }>,
  vocabulary: readonly string[],
  now: Date,
): RisingTerm[] {
  const end = now.getTime();
  const current: string[] = [];
  const previous: string[] = [];
  for (const { title, collectedAt } of titles) {
    const at = collectedAt.getTime();
    if (at > end - WEEK_MS && at <= end) current.push(fold(title));
    else if (at > end - 2 * WEEK_MS && at <= end - WEEK_MS) previous.push(fold(title));
  }
  if (current.length === 0) return [];

  const ranked: Array<RisingTerm & { rise: number }> = [];
  for (const word of vocabulary) {
    const pattern = compileTerm(word);
    if (pattern === null) continue;
    const count = current.filter((title) => pattern.test(title)).length;
    if (count < RISING_MIN_COUNT) continue;
    const before = previous.filter((title) => pattern.test(title)).length;
    const rise = count / current.length - (previous.length === 0 ? 0 : before / previous.length);
    if (rise <= 0) continue;
    ranked.push({ term: shownTerm(word), current: count, previous: before, rise });
  }

  return ranked
    .sort((a, b) => b.rise - a.rise || b.current - a.current || a.term.localeCompare(b.term))
    .slice(0, RISING_LIMIT)
    .map(({ term, current: count, previous: before }) => ({ term, current: count, previous: before }));
}
