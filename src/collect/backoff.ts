import type { Source } from "@/db/schema";

/*
 * How often a source that keeps failing is tried. A source that fails now and then is tried at every run. After
 * a long streak it is tried about once a day, so a feed its publisher deleted does not cost a request, and its
 * timeout, at every run until someone removes it from its pack.
 */

/** From this many failures in a row, the attempts are spaced. */
export const SPACED_AFTER_FAILURES = 5;

/**
 * How long a spaced source rests after an attempt, in hours: a day and one hour. The extra hour is what moves the
 * attempts around the clock: each one comes at least an hour later in the day than the one before. With 24 hours,
 * a feed that is down every morning and happened to be tried in the morning would be tried every morning for ever.
 */
export const SPACED_ATTEMPT_HOURS = 25;

const HOUR_MS = 60 * 60 * 1000;

/** Whether a run starting at `now` must leave the source alone. A last attempt dated after `now` (clock skew) is ignored. */
export function isResting(source: Pick<Source, "consecutiveFailures" | "lastRunAt">, now: Date): boolean {
  if (source.consecutiveFailures < SPACED_AFTER_FAILURES || source.lastRunAt === null) return false;
  const elapsed = now.getTime() - source.lastRunAt.getTime();
  return elapsed >= 0 && elapsed < SPACED_ATTEMPT_HOURS * HOUR_MS;
}
