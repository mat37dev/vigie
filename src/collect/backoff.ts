import type { Source } from "@/db/schema";

/*
 * How often a source that keeps failing is tried. A source that fails now and then is tried at every run. After
 * a long streak it is tried about once a day, so a feed its publisher deleted does not cost a request, and its
 * timeout, at every run until someone removes it from its pack. A site that asks to wait (`Retry-After`) is left
 * alone until the time it gives, within a limit.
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

/**
 * The longest a source is left alone because its site asked, in hours, whatever the site says. The planned runs are
 * four hours apart, two when GitHub starts one of them late: a longer wait would cost the next run, though the
 * site may well answer by then, as YouTube does every day at the end of its morning outage. A few requests a day
 * overload nobody.
 */
export const MAX_RETRY_AFTER_HOURS = 2;

/**
 * When a `Retry-After` header, a number of seconds or an HTTP date, asks to be tried again: at most
 * `MAX_RETRY_AFTER_HOURS` after `now`. Null when it is absent, unreadable, or not after `now`.
 */
export function retryTime(header: string | null, now: Date): Date | null {
  const value = header?.trim() ?? "";
  const seconds = /^\d+$/.test(value) ? Number(value) : null;
  // `Date` reads almost anything as a date ("-60" is one): only the form HTTP uses is tried.
  const date = /^[a-z]{3,9},? .+ GMT$/i.test(value) ? Date.parse(value) : NaN;
  const wait = seconds !== null ? seconds * 1000 : date - now.getTime();
  return wait > 0 ? new Date(now.getTime() + Math.min(wait, MAX_RETRY_AFTER_HOURS * HOUR_MS)) : null;
}

/** Whether a run starting at `now` must leave the source alone because its site asked. A time too far ahead (clock skew) is ignored. */
export function isPostponed(source: Pick<Source, "retryAt">, now: Date): boolean {
  if (source.retryAt === null) return false;
  const wait = source.retryAt.getTime() - now.getTime();
  return wait > 0 && wait <= MAX_RETRY_AFTER_HOURS * HOUR_MS;
}
