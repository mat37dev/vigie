import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SessionUser } from "@/auth/session";
import type { Db } from "@/db/client";
import { itemReads, items } from "@/db/schema";
import { type CommandDeps, discardCommand, markShownReadCommand, undoCommand } from "@/inbox/commands";
import { lastDiscard } from "@/inbox/queries";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack, addUser } from "../helpers/inbox";

const PACK = "salesforce";
const MEMBER: SessionUser = { id: "user-1", email: "member@example.com", name: "Member", handle: "member" };

let db: Db;
let signedIn: CommandDeps;

beforeEach(async () => {
  db = await createTestDb();
  await addUser(db, MEMBER.id);
  await addPack(db, PACK);
  signedIn = { db, getUser: async () => MEMBER };
});

afterEach(async () => {
  await closeTestDb(db);
});

/** The id the undo bar sends for the member's last discard. */
async function discardId(): Promise<string> {
  const last = await lastDiscard(db, { packId: PACK, userId: MEMBER.id, since: new Date(Date.now() - 60_000) });
  return String(last?.id);
}

async function stateOf(id: number) {
  const [row] = await db.select({ state: items.state }).from(items).where(eq(items.id, id));
  return row.state;
}

describe("undoCommand", () => {
  it("puts the discarded item back", async () => {
    const itemId = await addItem(db, PACK);
    await discardCommand(signedIn, { item: String(itemId) });

    expect(await undoCommand(signedIn, { kind: "discard", id: await discardId() })).toEqual({ status: "done" });
    expect(await stateOf(itemId)).toBe("new");
  });

  it("says there is nothing to undo when the item changed state meanwhile", async () => {
    const itemId = await addItem(db, PACK);
    await discardCommand(signedIn, { item: String(itemId) });
    const id = await discardId();
    // Another tab, or another member, put it back first.
    await db.update(items).set({ state: "new", decidedBy: null, decidedAt: null }).where(eq(items.id, itemId));

    expect(await undoCommand(signedIn, { kind: "discard", id })).toEqual({ status: "unchanged" });
  });

  it("makes the items of the last batch unread again, once", async () => {
    const itemId = await addItem(db, PACK);
    await markShownReadCommand(signedIn, { pack: PACK, mine: null, items: [String(itemId)] });
    const [batch] = await db.query.readBatches.findMany();

    expect(await undoCommand(signedIn, { kind: "read", id: String(batch.id) })).toEqual({ status: "done" });
    expect(await db.select().from(itemReads)).toEqual([]);
    expect(await undoCommand(signedIn, { kind: "read", id: String(batch.id) })).toEqual({ status: "unchanged" });
  });

  it("rejects an unknown kind or a bad id", async () => {
    expect(await undoCommand(signedIn, { kind: "keep", id: "1" })).toEqual({ status: "invalid" });
    expect(await undoCommand(signedIn, { kind: null, id: "1" })).toEqual({ status: "invalid" });
    expect(await undoCommand(signedIn, { kind: "discard", id: "abc" })).toEqual({ status: "invalid" });
    expect(await undoCommand(signedIn, { kind: "discard", id: "9".repeat(16) })).toEqual({ status: "invalid" });
    expect(await undoCommand(signedIn, { kind: "read", id: "0" })).toEqual({ status: "invalid" });
  });

  it("refuses a caller without a session, whatever the input", async () => {
    const anonymous = { db, getUser: async () => null };
    for (const kind of ["discard", "read", "keep"]) {
      expect(await undoCommand(anonymous, { kind, id: "1" }), kind).toEqual({ status: "forbidden" });
    }
  });
});
