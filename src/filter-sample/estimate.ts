/*
 * The share of the items set aside that should have come in, estimated from the samples the members reviewed.
 *
 * It is rescued / reviewed, all weeks together. A sample holds as many items in a busy week as in a quiet one, so this
 * is an average of the weeks, each for the number of items reviewed, and not the exact share of everything set aside
 * over the period: that one would need each week weighted by its volume. The page says so.
 */

/** Nothing is said before this many reviewed weeks: fewer say too little, and one odd week would make the figure. */
export const MIN_REVIEWED_WEEKS = 4;

/** What the reviewed samples of a pack hold. */
export type ReviewedCounts = { weeks: number; reviewed: number; rescued: number };

/** Shares between 0 and 1: the one found, and the ends of its 95% margin. */
export type MissShare = { share: number; low: number; high: number };

/** The chance left out at each end of a 95% margin. */
const TAIL = 0.025;

/** The estimate, or null while too few weeks were reviewed. */
export function estimateMissShare({ weeks, reviewed, rescued }: ReviewedCounts): MissShare | null {
  if (weeks < MIN_REVIEWED_WEEKS || reviewed === 0) {
    return null;
  }
  return { share: rescued / reviewed, ...exactInterval(rescued, reviewed) };
}

/**
 * The exact 95% interval of a proportion (Clopper-Pearson): every share under which finding as few as `count` in
 * `total`, or as many, had at least a 2.5% chance. Unlike the usual "± 1.96 standard errors", whose margin is zero when
 * nothing was found, it holds for small samples and rare misses: 0 of 80 still allows for 4.5%. It errs on the wide
 * side, also when the share changes from one week to the next or when a sample took nearly all there was.
 */
export function exactInterval(count: number, total: number): { low: number; high: number } {
  return {
    // As many as `count` or more is the same as at most `total - count` of the others.
    low: count === 0 ? 0 : 1 - highestShare(total - count, total),
    high: count === total ? 1 : highestShare(count, total),
  };
}

/** The highest share under which finding at most `count` in `total` still has the chance `TAIL`, by bisection. */
function highestShare(count: number, total: number): number {
  let [low, high] = [0, 1];
  // Each step halves the range: 50 of them go past the precision of the numbers.
  for (let step = 0; step < 50; step += 1) {
    const middle = (low + high) / 2;
    if (chanceOfAtMost(count, total, middle) > TAIL) {
      low = middle;
    } else {
      high = middle;
    }
  }
  return (low + high) / 2;
}

/** The chance of finding at most `count` in `total` when each has the chance `share` (binomial law). */
function chanceOfAtMost(count: number, total: number, share: number): number {
  let sum = 0;
  // In logarithms: the first terms are too small for a number once there are thousands of items.
  let term = total * Math.log1p(-share);
  for (let found = 0; found <= count; found += 1) {
    sum += Math.exp(term);
    term += Math.log((total - found) / (found + 1)) + Math.log(share) - Math.log1p(-share);
  }
  return sum;
}

/** A share as a percentage for the locale, such as "4.5%" or "0.032%": two digits, for these are often small. */
export function formatShare(share: number, locale: string): string {
  return new Intl.NumberFormat(locale, { style: "percent", maximumSignificantDigits: 2 }).format(share);
}
