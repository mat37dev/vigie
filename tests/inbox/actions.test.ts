import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAuth } from "@/auth/auth";
import { getSessionUser, type SessionUser } from "@/auth/session";
import type { Db } from "@/db/client";
import { itemReads, items } from "@/db/schema";
import {
  type CommandDeps,
  discardCommand,
  markReadCommand,
  markUnreadCommand,
  restoreCommand,
} from "@/inbox/commands";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack, addUser } from "../helpers/inbox";

const PACK = "salesforce";
const MEMBER: SessionUser = { id: "user-1", email: "member@example.com", name: "Member", handle: "member" };

let db: Db;
let itemId: number;
let signedIn: CommandDeps;

beforeEach(async () => {
  vi.stubEnv("BETTER_AUTH_SECRET", "test-only-secret-with-at-least-32-characters");
  vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
  db = await createTestDb();
  await addPack(db, PACK);
  itemId = await addItem(db, PACK);
  signedIn = { db, getUser: async () => MEMBER };
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await closeTestDb(db);
});

async function rowOf(id: number) {
  const [row] = await db.select().from(items).where(eq(items.id, id));
  return row;
}


describe("inbox commands", () => {
  it("the discard action refuses a caller without a session", async () => {
    const auth = createAuth({ db, logger: { log: () => undefined } });
    const before = await rowOf(itemId);

    const result = await discardCommand(
      { db, getUser: () => getSessionUser(new Headers(), auth) },
      { item: String(itemId) },
    );

    expect(result).toEqual({ status: "forbidden" });
    expect(await rowOf(itemId)).toEqual(before);
  });

  it("the restore action refuses a caller without a session", async () => {
    await db.update(items).set({ state: "discarded", decidedBy: "user-9" }).where(eq(items.id, itemId));
    const before = await rowOf(itemId);

    const result = await restoreCommand(
      { db, getUser: async () => null },
      { item: String(itemId) },
    );

    expect(result).toEqual({ status: "forbidden" });
    expect(await rowOf(itemId)).toEqual(before);
  });

  it("a signed-in member discards an item and the decision carries their id", async () => {
    const result = await discardCommand(signedIn, { item: String(itemId) });

    expect(result).toEqual({ status: "done", itemId });
    const row = await rowOf(itemId);
    expect(row.state).toBe("discarded");
    expect(row.decidedBy).toBe(MEMBER.id);
  });

  it("a signed-in member restores a discarded item", async () => {
    await discardCommand(signedIn, { item: String(itemId) });

    const result = await restoreCommand(signedIn, { item: String(itemId) });

    expect(result).toEqual({ status: "done", itemId });
    expect((await rowOf(itemId)).state).toBe("new");
  });

  it("an item that is no longer new is reported as unchanged", async () => {
    await discardCommand(signedIn, { item: String(itemId) });

    const again = await discardCommand(signedIn, { item: String(itemId) });

    expect(again).toEqual({ status: "unchanged", itemId });
  });

  it("rejects an item id that is not a positive integer, without touching the database", async () => {
    const before = await rowOf(itemId);

    for (const bad of ["0", "-1", "1.5", "1e3", "abc", "", " 1", "99999999999", null, undefined, 1]) {
      const result = await discardCommand(signedIn, { item: bad });
      expect(result, String(bad)).toEqual({ status: "invalid" });
    }

    expect(await rowOf(itemId)).toEqual(before);
  });

  describe("read status", () => {
    beforeEach(async () => {
      await addUser(db, MEMBER.id);
    });

    it("refuses a caller without a session, for both commands", async () => {
      for (const command of [markReadCommand, markUnreadCommand]) {
        const result = await command({ db, getUser: async () => null }, { item: String(itemId) });
        expect(result).toEqual({ status: "forbidden" });
      }
      expect(await db.select().from(itemReads)).toEqual([]);
    });

    it("marks an item read then unread for the signed-in member", async () => {
      expect(await markReadCommand(signedIn, { item: String(itemId) })).toEqual({ status: "done", itemId });
      expect(await db.select({ userId: itemReads.userId }).from(itemReads)).toEqual([{ userId: MEMBER.id }]);
      expect(await markReadCommand(signedIn, { item: String(itemId) })).toEqual({ status: "unchanged", itemId });

      expect(await markUnreadCommand(signedIn, { item: String(itemId) })).toEqual({ status: "done", itemId });
      expect(await db.select().from(itemReads)).toEqual([]);
      expect(await markUnreadCommand(signedIn, { item: String(itemId) })).toEqual({ status: "unchanged", itemId });
    });

    it("rejects an invalid item id and reports an unknown one as unchanged", async () => {
      expect(await markReadCommand(signedIn, { item: "abc" })).toEqual({ status: "invalid" });
      expect(await markReadCommand(signedIn, { item: "999999" })).toEqual({ status: "unchanged", itemId: 999999 });
      expect(await db.select().from(itemReads)).toEqual([]);
    });
  });
});
