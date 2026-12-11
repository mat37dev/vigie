import { lt } from "drizzle-orm";
import { rateLimit, session } from "@/db/auth-schema";
import type { Db } from "@/db/client";

/*
 * Housekeeping of the sign-in tables. A session past its expiry is refused but its row stays, and so does
 * the counter of every address that ever tried to sign in: nothing else deletes them.
 */

/** Far longer than any rate-limit window, so a counter still in use is never removed. */
export const RATE_LIMIT_RETENTION_HOURS = 24;

const HOUR_MS = 60 * 60 * 1000;

export type PurgedAuthRows = { sessions: number; rateLimits: number };

/** Delete the sessions past their expiry and the rate-limit counters left untouched for a day. */
export async function purgeAuthRows(db: Db, now: Date): Promise<PurgedAuthRows> {
  const sessions = await db.delete(session).where(lt(session.expiresAt, now)).returning({ id: session.id });
  const rateLimits = await db
    .delete(rateLimit)
    .where(lt(rateLimit.lastRequest, now.getTime() - RATE_LIMIT_RETENTION_HOURS * HOUR_MS))
    .returning({ id: rateLimit.id });
  return { sessions: sessions.length, rateLimits: rateLimits.length };
}
