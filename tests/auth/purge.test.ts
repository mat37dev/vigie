import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { purgeAuthRows, RATE_LIMIT_RETENTION_HOURS } from "@/auth/purge";
import { rateLimit, session, user } from "@/db/auth-schema";
import type { Db } from "@/db/client";
import { closeTestDb, createTestDb } from "../helpers/db";

const NOW = new Date("2026-12-11T12:00:00Z");
const HOUR_MS = 60 * 60 * 1000;
const hoursFromNow = (hours: number) => new Date(NOW.getTime() + hours * HOUR_MS);

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  await db.insert(user).values({ id: "u1", name: "Member", email: "member@example.com", handle: "member" });
});

afterEach(async () => {
  await closeTestDb(db);
});

function sessionRow(id: string, expiresAt: Date) {
  return { id, token: `token-${id}`, userId: "u1", expiresAt };
}

function rateRow(id: string, lastRequest: Date) {
  return { id, key: `key-${id}`, count: 1, lastRequest: lastRequest.getTime() };
}

describe("purgeAuthRows", () => {
  it("deletes the sessions past their expiry and keeps the others", async () => {
    await db.insert(session).values([
      sessionRow("expired", hoursFromNow(-1)),
      sessionRow("long-expired", hoursFromNow(-24 * 40)),
      sessionRow("valid", hoursFromNow(1)),
    ]);

    const purged = await purgeAuthRows(db, NOW);

    expect(purged.sessions).toBe(2);
    expect((await db.select({ id: session.id }).from(session)).map((row) => row.id)).toEqual(["valid"]);
  });

  it("deletes the rate-limit rows that no window can still use", async () => {
    await db.insert(rateLimit).values([
      rateRow("old", hoursFromNow(-RATE_LIMIT_RETENTION_HOURS - 1)),
      rateRow("recent", hoursFromNow(-1)),
      rateRow("at-the-limit", hoursFromNow(-RATE_LIMIT_RETENTION_HOURS)),
    ]);

    const purged = await purgeAuthRows(db, NOW);

    expect(purged.rateLimits).toBe(1);
    expect((await db.select({ id: rateLimit.id }).from(rateLimit)).map((row) => row.id).sort()).toEqual([
      "at-the-limit",
      "recent",
    ]);
  });

  it("does nothing on empty tables", async () => {
    expect(await purgeAuthRows(db, NOW)).toEqual({ sessions: 0, rateLimits: 0 });
  });

  it("never deletes a member", async () => {
    await db.insert(session).values([sessionRow("expired", hoursFromNow(-1))]);
    await purgeAuthRows(db, NOW);
    expect(await db.select({ id: user.id }).from(user)).toEqual([{ id: "u1" }]);
  });
});
