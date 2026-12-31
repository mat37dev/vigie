import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SessionUser } from "@/auth/session";
import type { Db } from "@/db/client";
import { items } from "@/db/schema";
import {
  type CommandDeps,
  discardCommand,
  discardManyCommand,
  discardReasonCommand,
  undoCommand,
} from "@/inbox/commands";
import { lastDiscard } from "@/inbox/queries";
import { DISCARD_REASONS, parseDiscardReason, ReasonQueue } from "@/inbox/reasons";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack, addUser } from "../helpers/inbox";

const PACK = "salesforce";
const ALICE: SessionUser = { id: "alice", email: "alice@example.com", name: "Alice", handle: "alice" };
const BRUNO: SessionUser = { id: "bruno", email: "bruno@example.com", name: "Bruno", handle: "bruno" };

describe("parseDiscardReason", () => {
  it("knows the four reasons, and the empty value that takes one back", () => {
    expect(DISCARD_REASONS.map(parseDiscardReason)).toEqual(["off-topic", "redundant", "shallow", "outdated"]);
    expect(parseDiscardReason("")).toBeNull();
    for (const bad of ["boring", "OFF-TOPIC", null, undefined, 1, ["off-topic"]]) {
      expect(parseDiscardReason(bad), String(bad)).toBeUndefined();
    }
  });
});

describe("ReasonQueue", () => {
  it("gives the reason at once when the bar shows the last discard", () => {
    const queue = new ReasonQueue();
    expect(queue.give("shallow", 0)).toBe(true);
    queue.discarding([1], 0);
    expect(queue.shown(1, 100)).toBeNull();
    expect(queue.pending(100)).toBe(false);
    expect(queue.give("shallow", 200)).toBe(true);
  });

  it("holds a reason typed before the bar shows its discard, and never gives it to the older one", () => {
    const queue = new ReasonQueue();
    queue.discarding([2, 3], 0);
    expect(queue.give("off-topic", 10)).toBe(false);
    expect(queue.shown(1, 20)).toBeNull();
    expect(queue.shown(3, 30)).toBe("off-topic");
    expect(queue.shown(3, 40)).toBeNull();
  });

  it("keeps each reason with its own discard when several are on their way", () => {
    const queue = new ReasonQueue();
    queue.discarding([1], 0);
    queue.give("off-topic", 1);
    queue.discarding([2], 2);
    queue.give("outdated", 3);
    expect(queue.shown(1, 10)).toBe("off-topic");
    expect(queue.shown(2, 20)).toBe("outdated");
  });

  it("takes a discard sent twice for one, forgets it after an undo, and gives up after ten seconds", () => {
    const queue = new ReasonQueue();
    queue.discarding([1], 0);
    queue.discarding([1], 1);
    queue.shown(1, 2);
    expect(queue.pending(3)).toBe(false);

    queue.discarding([2], 10);
    queue.clear();
    expect(queue.pending(11)).toBe(false);

    queue.discarding([3], 20);
    expect(queue.pending(10_020)).toBe(true);
    expect(queue.pending(10_021)).toBe(false);
    expect(queue.give("shallow", 10_021)).toBe(true);
  });
});

describe("discardReasonCommand", () => {
  let db: Db;
  let alice: CommandDeps;
  let bruno: CommandDeps;

  beforeEach(async () => {
    db = await createTestDb();
    await addUser(db, ALICE.id);
    await addUser(db, BRUNO.id);
    await addPack(db, PACK);
    alice = { db, getUser: async () => ALICE };
    bruno = { db, getUser: async () => BRUNO };
  });

  afterEach(async () => {
    await closeTestDb(db);
  });

  const row = async (id: number) => (await db.select().from(items).where(eq(items.id, id)))[0];
  const offer = () => lastDiscard(db, { packId: PACK, userId: ALICE.id, since: new Date(Date.now() - 60_000) });
  const lastId = async () => String((await offer())?.id);

  it("adds the reason to a discard, changes it, takes it back, and never moves its date", async () => {
    const id = await addItem(db, PACK);
    await discardCommand(alice, { item: String(id) });
    const before = await row(id);
    expect(before.discardReason).toBeNull();
    expect((await offer())?.reason).toBeNull();

    for (const [sent, stored] of [["off-topic", "off-topic"], ["shallow", "shallow"], ["", null]] as const) {
      expect(await discardReasonCommand(alice, { id: await lastId(), reason: sent })).toEqual({ status: "done", count: 1 });
      expect(await row(id)).toEqual({ ...before, discardReason: stored });
      expect((await offer())?.reason).toBe(stored);
    }
  });

  it("goes on every item of a bulk discard, and the undo erases it from all of them", async () => {
    const other = await addItem(db, PACK);
    await discardCommand(alice, { item: String(other) });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const batch = [await addItem(db, PACK), await addItem(db, PACK)];
    await discardManyCommand(alice, { pack: PACK, source: `${PACK}/feed`, items: batch.join(",") });
    const discardId = await lastId();

    expect(await discardReasonCommand(alice, { id: discardId, reason: "redundant" })).toEqual({ status: "done", count: 2 });
    expect((await row(batch[0])).discardReason).toBe("redundant");
    expect((await row(batch[1])).discardReason).toBe("redundant");
    expect((await row(other)).discardReason).toBeNull();

    expect(await undoCommand(alice, { kind: "discard", id: discardId })).toEqual({ status: "done" });
    for (const id of batch) {
      expect(await row(id)).toMatchObject({ state: "new", decidedAt: null, discardReason: null });
    }
    // Nothing is discarded any more: a late reason changes nothing.
    expect(await discardReasonCommand(alice, { id: discardId, reason: "redundant" })).toEqual({ status: "unchanged" });
    expect((await row(batch[0])).discardReason).toBeNull();
  });

  it("refuses an anonymous caller, another member's discard and a malformed input", async () => {
    const id = await addItem(db, PACK);
    await discardCommand(alice, { item: String(id) });
    const discardId = await lastId();

    expect(await discardReasonCommand({ db, getUser: async () => null }, { id: discardId, reason: "shallow" })).toEqual({ status: "forbidden" });
    expect(await discardReasonCommand(bruno, { id: discardId, reason: "shallow" })).toEqual({ status: "unchanged" });
    for (const input of [{ id: "x", reason: "shallow" }, { id: discardId, reason: "boring" }, { id: discardId, reason: null }]) {
      expect(await discardReasonCommand(alice, input)).toEqual({ status: "invalid" });
    }
    expect((await row(id)).discardReason).toBeNull();
  });
});
