import { compileTerm, fold, termKey } from "@/collect/filter";
import { addDays, startOfDay } from "@/digests/week";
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

/** Weeks shown for a rising term, this one included. They are periods of 7 days that end today, not ISO weeks. */
export const RISING_WEEKS = 8;

/**
 * A period of 7 days in Paris, its first and last day written `YYYY-MM-DD`, with the number of titles holding a term.
 * The count is null for a week the collection did not cover, which is not a count of 0.
 */
export type RisingWeek = { from: string; to: string; count: number | null };

/**
 * A term of the pack with the number of titles holding it this week and the week before, which are also the last two
 * of its `weeks`. Those go from the oldest to this one.
 */
export type RisingTerm = { term: string; current: number; previous: number; weeks: RisingWeek[] };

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
 * The terms whose share of titles rose over the 7 days in Paris that end with `today`, compared with the 7 days
 * before them; at least `RISING_MIN_COUNT` titles this week. Whole days, like the other charts: the result depends
 * on the day alone, so it can be kept for the day. Ranked by rise of share, then by count this week, then by name;
 * `RISING_LIMIT` at most. A term is shown as written in the pack, a prefix term with an ellipsis instead of its `*`
 * (see `shownTerm`).
 *
 * Each term comes with its last `RISING_WEEKS` weeks, counted the same way. `firstDay` is the day of the first item of
 * the pack: a week counts from the day after it. That first collection takes in all the sources still list, up to
 * two weeks of entries at once, and would draw a peak that never was.
 */
export function risingTerms(
  titles: ReadonlyArray<{ title: string; collectedAt: Date }>,
  vocabulary: readonly string[],
  { today, firstDay }: { today: string; firstDay: string },
): RisingTerm[] {
  const starts = Array.from({ length: RISING_WEEKS }, (_, index) => addDays(today, 1 - 7 * (RISING_WEEKS - index)));
  const bounds = [...starts, addDays(today, 1)].map((day) => startOfDay(day).getTime());
  const weeks: string[][] = starts.map(() => []);
  for (const { title, collectedAt } of titles) {
    const at = collectedAt.getTime();
    // Before the first bound, this is -1; past the last one, the week after this one: neither exists.
    weeks[bounds.findLastIndex((bound) => at >= bound)]?.push(fold(title));
  }
  const [previous, current] = weeks.slice(-2);
  if (current.length === 0) return [];

  const holding = (pattern: RegExp, week: string[]) => week.filter((title) => pattern.test(title)).length;
  const ranked: Array<Omit<RisingTerm, "weeks"> & { pattern: RegExp; rise: number }> = [];
  for (const word of vocabulary) {
    const pattern = compileTerm(word);
    if (pattern === null) continue;
    const count = holding(pattern, current);
    if (count < RISING_MIN_COUNT) continue;
    const before = holding(pattern, previous);
    const rise = count / current.length - (previous.length === 0 ? 0 : before / previous.length);
    if (rise <= 0) continue;
    ranked.push({ term: shownTerm(word), current: count, previous: before, pattern, rise });
  }

  // The two weeks compared are always known: their counts are written beside.
  const known = (index: number) => index >= RISING_WEEKS - 2 || starts[index] > firstDay;
  return ranked
    .sort((a, b) => b.rise - a.rise || b.current - a.current || a.term.localeCompare(b.term))
    .slice(0, RISING_LIMIT)
    .map(({ term, current: count, previous: before, pattern }) => ({
      term,
      current: count,
      previous: before,
      weeks: starts.map((from, index) => ({
        from,
        to: addDays(from, 6),
        count: known(index) ? holding(pattern, weeks[index]) : null,
      })),
    }));
}
