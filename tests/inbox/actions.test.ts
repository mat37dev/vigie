import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAuth } from "@/auth/auth";
import { getSessionUser, type SessionUser } from "@/auth/session";
import type { Db } from "@/db/client";
import { items } from "@/db/schema";
import { type CommandDeps, discardCommand, restoreCommand } from "@/inbox/commands";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack } from "../helpers/inbox";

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
      { item: String(itemId), pack: PACK },
    );

    expect(result).toEqual({ status: "forbidden" });
    expect(await rowOf(itemId)).toEqual(before);
  });

  it("the restore action refuses a caller without a session", async () => {
    await db.update(items).set({ state: "discarded", decidedBy: "user-9" }).where(eq(items.id, itemId));
    const before = await rowOf(itemId);

    const result = await restoreCommand(
      { db, getUser: async () => null },
      { item: String(itemId), pack: PACK },
    );

    expect(result).toEqual({ status: "forbidden" });
    expect(await rowOf(itemId)).toEqual(before);
  });

  it("a signed-in member discards an item and the decision carries their id", async () => {
    const result = await discardCommand(signedIn, { item: String(itemId), pack: PACK });

    expect(result).toEqual({ status: "done", itemId, packId: PACK });
    const row = await rowOf(itemId);
    expect(row.state).toBe("discarded");
    expect(row.decidedBy).toBe(MEMBER.id);
  });

  it("a signed-in member restores a discarded item", async () => {
    await discardCommand(signedIn, { item: String(itemId), pack: PACK });

    const result = await restoreCommand(signedIn, { item: String(itemId), pack: PACK });

    expect(result).toEqual({ status: "done", itemId, packId: PACK });
    expect((await rowOf(itemId)).state).toBe("new");
  });

  it("an item that is no longer new is reported as unchanged", async () => {
    await discardCommand(signedIn, { item: String(itemId), pack: PACK });

    const again = await discardCommand(signedIn, { item: String(itemId), pack: PACK });

    expect(again).toEqual({ status: "unchanged", itemId, packId: PACK });
  });

  it("rejects an item id that is not a positive integer, without touching the database", async () => {
    const before = await rowOf(itemId);

    for (const bad of ["0", "-1", "1.5", "1e3", "abc", "", " 1", "99999999999", null, undefined, 1]) {
      const result = await discardCommand(signedIn, { item: bad, pack: PACK });
      expect(result, String(bad)).toEqual({ status: "invalid" });
    }

    expect(await rowOf(itemId)).toEqual(before);
  });

  it("rejects a pack that does not exist", async () => {
    for (const bad of ["missing", "", null, undefined, 3]) {
      const result = await discardCommand(signedIn, { item: String(itemId), pack: bad });
      expect(result, String(bad)).toEqual({ status: "invalid" });
    }

    expect((await rowOf(itemId)).state).toBe("new");
  });
});
