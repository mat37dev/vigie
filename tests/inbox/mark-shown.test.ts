import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SessionUser } from "@/auth/session";
import type { Db } from "@/db/client";
import { itemReads, readBatches } from "@/db/schema";
import { type CommandDeps, markShownReadCommand, undoReadBatchCommand } from "@/inbox/commands";
import { INBOX_PAGE_SIZE, lastReadBatch, markRead } from "@/inbox/queries";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack, addUser } from "../helpers/inbox";

const PACK = "salesforce";
const ALICE: SessionUser = { id: "alice", email: "alice@example.com", name: "Alice", handle: "alice" };
const BOB: SessionUser = { id: "bob", email: "bob@example.com", name: "Bob", handle: "bob" };
const LONG_AGO = new Date("2000-01-01T00:00:00Z");

let db: Db;
let asAlice: CommandDeps;
let asBob: CommandDeps;

beforeEach(async () => {
  db = await createTestDb();
  await addUser(db, ALICE.id);
  await addUser(db, BOB.id);
  await addPack(db, PACK, [
    { key: "mine", owner: "Alice" },
    { key: "theirs", owner: "bob" },
  ]);
  await addPack(db, "other", [{ key: "feed" }]);
  asAlice = { db, getUser: async () => ALICE };
  asBob = { db, getUser: async () => BOB };
});

afterEach(async () => {
  await closeTestDb(db);
});

async function readIds(userId: string): Promise<number[]> {
  const rows = await db.select({ itemId: itemReads.itemId }).from(itemReads).where(eq(itemReads.userId, userId));
  return rows.map((row) => row.itemId).sort((a, b) => a - b);
}

const ids = (...values: number[]) => values.map(String);

describe("markShownReadCommand", () => {
  it("marks only the items sent, for the member only", async () => {
    const a = await addItem(db, PACK, { sourceKey: "mine" });
    const b = await addItem(db, PACK, { sourceKey: "theirs" });
    const notShown = await addItem(db, PACK, { sourceKey: "mine" });

    const result = await markShownReadCommand(asAlice, { pack: PACK, mine: null, items: ids(a, b) });

    expect(result).toEqual({ status: "done", count: 2 });
    expect(await readIds(ALICE.id)).toEqual([a, b]);
    expect(await readIds(ALICE.id)).not.toContain(notShown);
    // The other member's status is untouched.
    expect(await readIds(BOB.id)).toEqual([]);
  });

  it("ignores ids outside the view: another pack, items no longer to triage, others' sources in my sources", async () => {
    const shown = await addItem(db, PACK, { sourceKey: "mine" });
    const theirs = await addItem(db, PACK, { sourceKey: "theirs" });
    const kept = await addItem(db, PACK, { sourceKey: "mine", state: "retained" });
    const elsewhere = await addItem(db, "other");

    const result = await markShownReadCommand(asAlice, { pack: PACK, mine: "1", items: ids(shown, theirs, kept, elsewhere, 999_999) });

    expect(result).toEqual({ status: "done", count: 1 });
    expect(await readIds(ALICE.id)).toEqual([shown]);
  });

  it("is idempotent: marking the same page again changes nothing and keeps the batch", async () => {
    const a = await addItem(db, PACK, { sourceKey: "mine" });
    await markShownReadCommand(asAlice, { pack: PACK, mine: null, items: ids(a) });
    const [batch] = await db.select().from(readBatches);

    expect(await markShownReadCommand(asAlice, { pack: PACK, mine: null, items: ids(a, a) })).toEqual({ status: "unchanged" });
    expect(await readIds(ALICE.id)).toEqual([a]);
    expect(await db.select().from(readBatches)).toEqual([batch]);
  });

  it("refuses a caller without a session, and malformed input, without writing anything", async () => {
    const a = await addItem(db, PACK, { sourceKey: "mine" });
    const anonymous: CommandDeps = { db, getUser: async () => null };

    expect(await markShownReadCommand(anonymous, { pack: PACK, mine: null, items: ids(a) })).toEqual({ status: "forbidden" });
    expect(await markShownReadCommand(asAlice, { pack: PACK, mine: null, items: [] })).toEqual({ status: "invalid" });
    expect(await markShownReadCommand(asAlice, { pack: PACK, mine: null, items: [String(a), "1e3"] })).toEqual({ status: "invalid" });
    expect(await markShownReadCommand(asAlice, { pack: null, mine: null, items: ids(a) })).toEqual({ status: "invalid" });
    const tooMany = Array.from({ length: INBOX_PAGE_SIZE + 1 }, (_, index) => String(index + 1));
    expect(await markShownReadCommand(asAlice, { pack: PACK, mine: null, items: tooMany })).toEqual({ status: "invalid" });
    expect(await readIds(ALICE.id)).toEqual([]);
    expect(await db.select().from(readBatches)).toEqual([]);
  });
});

describe("undoReadBatchCommand", () => {
  it("restores exactly the unread state from before: items read earlier stay read", async () => {
    const readBefore = await addItem(db, PACK, { sourceKey: "mine" });
    const a = await addItem(db, PACK, { sourceKey: "mine" });
    const b = await addItem(db, PACK, { sourceKey: "theirs" });
    await markRead(db, readBefore, ALICE.id);
    await markRead(db, a, BOB.id);
    await markShownReadCommand(asAlice, { pack: PACK, mine: null, items: ids(readBefore, a, b) });
    const batch = await lastReadBatch(db, { packId: PACK, userId: ALICE.id, since: LONG_AGO });
    expect(batch).toMatchObject({ count: 2 });

    expect(await undoReadBatchCommand(asAlice, { batch: String(batch?.id) })).toEqual({ status: "done", count: 0 });

    expect(await readIds(ALICE.id)).toEqual([readBefore]);
    // Bob's own read status stays as it was.
    expect(await readIds(BOB.id)).toEqual([a]);
    expect(await lastReadBatch(db, { packId: PACK, userId: ALICE.id, since: LONG_AGO })).toBeNull();
    // A second undo finds nothing to do.
    expect(await undoReadBatchCommand(asAlice, { batch: String(batch?.id) })).toEqual({ status: "unchanged" });
  });

  it("never undoes another member's batch", async () => {
    const a = await addItem(db, PACK, { sourceKey: "mine" });
    await markShownReadCommand(asAlice, { pack: PACK, mine: null, items: ids(a) });
    const batch = await lastReadBatch(db, { packId: PACK, userId: ALICE.id, since: LONG_AGO });

    expect(await undoReadBatchCommand(asBob, { batch: String(batch?.id) })).toEqual({ status: "unchanged" });
    expect(await readIds(ALICE.id)).toEqual([a]);
  });

  it("refuses a caller without a session and an invalid batch id", async () => {
    expect(await undoReadBatchCommand({ db, getUser: async () => null }, { batch: "1" })).toEqual({ status: "forbidden" });
    expect(await undoReadBatchCommand(asAlice, { batch: "abc" })).toEqual({ status: "invalid" });
  });
});

describe("lastReadBatch", () => {
  it("keeps one batch per member and pack, the latest, within the undo window", async () => {
    const a = await addItem(db, PACK, { sourceKey: "mine" });
    const b = await addItem(db, PACK, { sourceKey: "mine" });
    await markShownReadCommand(asAlice, { pack: PACK, mine: null, items: ids(a) });
    await markShownReadCommand(asAlice, { pack: PACK, mine: null, items: ids(a, b) });

    const rows = await db.select().from(readBatches).where(and(eq(readBatches.userId, ALICE.id), eq(readBatches.packId, PACK)));
    expect(rows.map((row) => row.itemIds)).toEqual([[b]]);
    expect(await lastReadBatch(db, { packId: PACK, userId: ALICE.id, since: LONG_AGO })).toMatchObject({ count: 1 });
    expect(await lastReadBatch(db, { packId: PACK, userId: BOB.id, since: LONG_AGO })).toBeNull();
    expect(await lastReadBatch(db, { packId: "other", userId: ALICE.id, since: LONG_AGO })).toBeNull();
    expect(await lastReadBatch(db, { packId: PACK, userId: ALICE.id, since: new Date(Date.now() + 60_000) })).toBeNull();
  });
});
