import { timingSafeEqual } from "node:crypto";

/*
 * The morning safety net of the collection. GitHub runs scheduled workflows when it can and skips many of them,
 * but it does not skip a run asked for by hand (`workflow_dispatch`). A daily cron job of the host calls a
 * route that asks for such a run when the last collection is too old.
 */

/**
 * Age of the last collection, in hours, past which the morning check asks for a new run. The check comes between
 * 09:00 and 10:00 UTC: a run of the evening before, planned at 20:17, is then more than 12 hours old, and the
 * morning run, planned at 08:17, is not. So it asks for a run when the morning one is
 * missing, unless GitHub started the evening one so late that it is still recent.
 */
export const RETRIGGER_AFTER_HOURS = 12;

const HOUR_MS = 60 * 60 * 1000;

/**
 * Whether to ask for a collection: none was ever recorded, or the last one ended more than
 * `RETRIGGER_AFTER_HOURS` hours before `now`. A run dated after `now` (clock skew) is recent.
 */
export function shouldTriggerCollect(lastCollectionAt: Date | null, now: Date): boolean {
  return lastCollectionAt === null || now.getTime() - lastCollectionAt.getTime() > RETRIGGER_AFTER_HOURS * HOUR_MS;
}

/** Asks GitHub to run the collect workflow on `main`. GitHub answers 204 when the run is queued. */
export async function dispatchCollect(opts: {
  fetch: typeof fetch;
  token: string;
  repository: string;
}): Promise<{ ok: true } | { ok: false; status: number }> {
  const response = await opts.fetch(
    `https://api.github.com/repos/${opts.repository}/actions/workflows/collect.yml/dispatches`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${opts.token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ref: "main" }),
    },
  );
  return response.ok ? { ok: true } : { ok: false, status: response.status };
}

/**
 * Whether a request carries the cron secret, as the host sends it (`Authorization: Bearer <secret>`). Without a
 * secret set, nothing is authorized. The comparison takes the same time whatever the header holds.
 */
export function isAuthorizedCron(header: string | null, secret: string | undefined): boolean {
  if (!secret || header === null) {
    return false;
  }
  const given = Buffer.from(header);
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
