/**
 * The default times of the self-hosted scheduler, in UTC. The scheduler is punctual, so three runs a day are
 * enough. The workflow on GitHub Actions (`.github/workflows/collect.yml`) may be delayed or skipped by GitHub, so
 * on Vercel a morning cron job starts it when the last collection is too old (`src/collect/dispatch.ts`).
 * All of them avoid the early hours: YouTube's feeds are often down until about 08:00 UTC.
 */
export const DEFAULT_COLLECT_TIMES = "08:17,14:17,20:17";

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const MINUTE_MS = 60_000;
const DAY_MINUTES = 24 * 60;

/**
 * Parses a comma-separated list of `HH:MM` times of day, in UTC, into minutes after midnight, sorted and without
 * duplicates. Throws on an empty list or a malformed time, so that a typo stops the scheduler at once instead
 * of leaving the watch without collections.
 */
export function parseTimes(value: string): number[] {
  const entries = value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (entries.length === 0) {
    throw new Error("COLLECT_TIMES lists no time");
  }
  const minutes = entries.map((entry) => {
    const match = TIME.exec(entry);
    if (!match) {
      throw new Error(`COLLECT_TIMES: "${entry}" is not a time such as 08:17`);
    }
    return Number(match[1]) * 60 + Number(match[2]);
  });
  return [...new Set(minutes)].sort((a, b) => a - b);
}

/** The first of the given times (minutes after midnight UTC, sorted) strictly after `now`, today or tomorrow. */
export function nextRunAt(now: Date, times: readonly number[]): Date {
  const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const later = times.find((minute) => midnight + minute * MINUTE_MS > now.getTime());
  const minute = later ?? (times[0] ?? 0) + DAY_MINUTES;
  return new Date(midnight + minute * MINUTE_MS);
}
