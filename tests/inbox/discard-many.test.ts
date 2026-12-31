import { eq, inArray } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SessionUser } from "@/auth/session";
import type { Db } from "@/db/client";
import { items } from "@/db/schema";
import {
  type CommandDeps,
  discardCommand,
  discardManyCommand,
  previewSourceCommand,
  undoCommand,
} from "@/inbox/commands";
import { lastDiscard, listInbox, MAX_BATCH_ITEMS } from "@/inbox/queries";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack, addUser } from "../helpers/inbox";

const PACK = "salesforce";
const BLOG = `${PACK}/blog`;
const ALICE: SessionUser = { id: "alice", email: "alice@example.com", name: "Alice", handle: "alice" };
const BRUNO: SessionUser = { id: "bruno", email: "bruno@example.com", name: "Bruno", handle: "bruno" };

let db: Db;
let alice: CommandDeps;
let bruno: CommandDeps;

beforeEach(async () => {
  db = await createTestDb();
  await addUser(db, ALICE.id);
  await addUser(db, BRUNO.id);
  await addPack(db, PACK, [
    { key: "blog", name: "The blog" },
    { key: "forum", name: "The forum" },
    { key: "manual", name: "manual", type: "manual" },
  ]);
  await addPack(db, "design-web", [{ key: "blog" }]);
  alice = { db, getUser: async () => ALICE };
  bruno = { db, getUser: async () => BRUNO };
});

afterEach(async () => {
  await closeTestDb(db);
});

async function addMany(count: number, sourceKey = "blog", packId = PACK): Promise<number[]> {
  const ids: number[] = [];
  for (let index = 0; index < count; index++) ids.push(await addItem(db, packId, { sourceKey }));
  return ids;
}

async function rows() {
  return db.select().from(items).orderBy(items.id);
}

async function idsIn(state: "new" | "discarded" | "retained"): Promise<number[]> {
  return (await rows()).filter((row) => row.state === state).map((row) => row.id);
}

const offer = (user: SessionUser) => lastDiscard(db, { packId: PACK, userId: user.id, since: new Date(Date.now() - 60_000) });

/** The clock of the test database ticks in milliseconds: two commands in a row could share one. */
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

describe("discardManyCommand", () => {
  it("discards the selection at once, and records who and when", async () => {
    const [first, second, third] = await addMany(3);

    expect(await discardManyCommand(alice, { pack: PACK, items: `${first},${third}` })).toEqual({ status: "done", count: 2 });

    const [a, b, c] = await rows();
    expect([a.state, b.state, c.state]).toEqual(["discarded", "new", "discarded"]);
    expect(a.decidedBy).toBe(ALICE.id);
    expect(a.decidedAt).toEqual(c.decidedAt);
    expect(b.id).toBe(second);
    expect(b.decidedAt).toBeNull();
  });

  it("leaves alone the items of another pack, the ones already decided and the ones that do not exist", async () => {
    const [mine, kept, theirs] = await addMany(3);
    const [elsewhere] = await addMany(1, "blog", "design-web");
    await db.update(items).set({ state: "retained", decidedBy: BRUNO.id, decidedAt: new Date() }).where(eq(items.id, kept));
    await discardCommand(bruno, { item: String(theirs) });
    const before = (await rows()).filter((row) => row.id !== mine);

    const result = await discardManyCommand(alice, { pack: PACK, items: [mine, kept, theirs, elsewhere, 999_999].join(",") });

    expect(result).toEqual({ status: "done", count: 1 });
    expect((await rows()).filter((row) => row.id !== mine)).toEqual(before);
  });

  it("keeps to the source when one is given", async () => {
    const [blog] = await addMany(1);
    const [forum] = await addMany(1, "forum");

    expect(await discardManyCommand(alice, { pack: PACK, source: BLOG, items: `${blog},${forum}` })).toEqual({ status: "done", count: 1 });
    expect(await idsIn("new")).toEqual([forum]);
    // The source of another pack never matches the pack.
    expect(await discardManyCommand(alice, { pack: "design-web", source: BLOG, items: String(forum) })).toEqual({ status: "unchanged" });
  });

  it("says nothing changed when every item was decided meanwhile", async () => {
    const [id] = await addMany(1);
    await discardCommand(bruno, { item: String(id) });

    expect(await discardManyCommand(alice, { pack: PACK, items: String(id) })).toEqual({ status: "unchanged" });
    expect((await rows())[0].decidedBy).toBe(BRUNO.id);
  });

  it("refuses a caller without a session, whatever the input", async () => {
    const [id] = await addMany(1);
    const anonymous = { db, getUser: async () => null };

    expect(await discardManyCommand(anonymous, { pack: PACK, items: String(id) })).toEqual({ status: "forbidden" });
    expect(await discardManyCommand(anonymous, { pack: null, items: "x" })).toEqual({ status: "forbidden" });
    expect(await idsIn("new")).toEqual([id]);
  });

  it("rejects a malformed or huge list, a missing pack and a bad source, and discards nothing", async () => {
    const [id] = await addMany(1);
    const huge = Array.from({ length: MAX_BATCH_ITEMS + 1 }, (_, index) => index + 1).join(",");
    for (const bad of ["", ",", `${id},`, `${id},abc`, `${id};2`, `${id}, 2`, "0", "-1", "99999999999", huge, "1".repeat(1_000_000), null, undefined, [id]]) {
      expect(await discardManyCommand(alice, { pack: PACK, items: bad }), String(bad).slice(0, 20)).toEqual({ status: "invalid" });
    }
    for (const pack of ["", null, undefined, 3]) {
      expect(await discardManyCommand(alice, { pack, items: String(id) }), String(pack)).toEqual({ status: "invalid" });
    }
    for (const source of ["", 3]) {
      expect(await discardManyCommand(alice, { pack: PACK, source, items: String(id) }), String(source)).toEqual({ status: "invalid" });
    }
    expect(await idsIn("new")).toEqual([id]);
  });

  it("counts an id sent twice once", async () => {
    const [id] = await addMany(1);
    expect(await discardManyCommand(alice, { pack: PACK, items: `${id},${id}` })).toEqual({ status: "done", count: 1 });
  });
});

describe("previewSourceCommand", () => {
  it("lists every unsorted item of the source, and only them", async () => {
    const blog = await addMany(60);
    await addMany(2, "forum");
    await addMany(1, "blog", "design-web");
    await discardCommand(bruno, { item: String(blog[0]) });

    expect(await previewSourceCommand(alice, { pack: PACK, source: BLOG })).toEqual({
      status: "done",
      itemIds: blog.slice(1),
    });
  });

  it("an item that arrives after the count stays in the inbox", async () => {
    const counted = await addMany(2);
    const preview = await previewSourceCommand(alice, { pack: PACK, source: BLOG });
    const [late] = await addMany(1);
    if (preview.status !== "done") throw new Error("no preview");

    const result = await discardManyCommand(alice, { pack: PACK, source: BLOG, items: preview.itemIds.join(",") });

    expect(result).toEqual({ status: "done", count: 2 });
    expect(await idsIn("discarded")).toEqual(counted);
    expect(await idsIn("new")).toEqual([late]);
  });

  it("offers nothing for the items added by hand, an unknown source or the source of another pack", async () => {
    await addMany(1, "manual");
    for (const [pack, source] of [[PACK, `${PACK}/manual`], [PACK, "nowhere"], ["design-web", BLOG]]) {
      expect(await previewSourceCommand(alice, { pack, source }), source).toEqual({ status: "unchanged" });
    }
  });

  it("checks the session, then the input", async () => {
    expect(await previewSourceCommand({ db, getUser: async () => null }, { pack: PACK, source: BLOG })).toEqual({ status: "forbidden" });
    for (const bad of [null, undefined, "", 3]) {
      expect(await previewSourceCommand(alice, { pack: PACK, source: bad })).toEqual({ status: "invalid" });
      expect(await previewSourceCommand(alice, { pack: bad, source: BLOG })).toEqual({ status: "invalid" });
    }
  });
});

describe("undoing a batch", () => {
  it.each([1, 50, 500])("one undo restores the whole batch of %i, and only it", async (count) => {
    const [earlier] = await addMany(1);
    await discardCommand(alice, { item: String(earlier) });
    await tick();
    const [theirs] = await addMany(1);
    await discardCommand(bruno, { item: String(theirs) });
    await tick();
    const batch = await addMany(count);
    await discardManyCommand(alice, { pack: PACK, source: BLOG, items: batch.join(",") });

    const undoable = await offer(ALICE);
    expect(undoable).toMatchObject({ count });
    expect(await undoCommand(alice, { kind: "discard", id: String(undoable?.id) })).toEqual({ status: "done" });

    expect(await idsIn("new")).toEqual(batch);
    expect(await idsIn("discarded")).toEqual([earlier, theirs]);
    const restored = await db.select().from(items).where(inArray(items.id, batch));
    expect(restored.every((row) => row.decidedBy === null && row.decidedAt === null)).toBe(true);
    // The same undo, sent again, finds nothing; the discard before it is offered next.
    expect(await undoCommand(alice, { kind: "discard", id: String(undoable?.id) })).toEqual({ status: "unchanged" });
    expect(await offer(ALICE)).toMatchObject({ itemId: earlier, count: 1 });
  }, 60_000);

  it("leaves alone what the other member decided in the meantime", async () => {
    const [kept, again, restored, left] = await addMany(4);
    await discardManyCommand(alice, { pack: PACK, items: [kept, again, restored, left].join(",") });
    const undoable = await offer(ALICE);
    // Bruno put three of them back, then kept one and discarded another.
    await db.update(items).set({ state: "new", decidedBy: null, decidedAt: null }).where(inArray(items.id, [kept, again, restored]));
    await db.update(items).set({ state: "retained", decidedBy: BRUNO.id, decidedAt: new Date() }).where(eq(items.id, kept));
    await tick();
    await discardCommand(bruno, { item: String(again) });

    expect(await offer(ALICE)).toMatchObject({ id: undoable?.id, itemId: left, count: 1 });
    expect(await undoCommand(alice, { kind: "discard", id: String(undoable?.id) })).toEqual({ status: "done" });

    expect(await idsIn("new")).toEqual([restored, left]);
    expect(await idsIn("retained")).toEqual([kept]);
    expect((await rows()).find((row) => row.id === again)).toMatchObject({ state: "discarded", decidedBy: BRUNO.id });
  });

  it("a member cannot undo the batch of the other", async () => {
    const batch = await addMany(2);
    await discardManyCommand(alice, { pack: PACK, items: batch.join(",") });
    const undoable = await offer(ALICE);

    expect(await undoCommand(bruno, { kind: "discard", id: String(undoable?.id) })).toEqual({ status: "unchanged" });
    expect(await idsIn("discarded")).toEqual(batch);
    expect(await offer(BRUNO)).toBeNull();
  });

  it("offers the item of the batch that comes first in the inbox, for the focus", async () => {
    const recent = await addItem(db, PACK, { sourceKey: "blog", title: "Recent", publishedAt: new Date("2026-12-30T00:00:00Z") });
    const old = await addItem(db, PACK, { sourceKey: "blog", title: "Old", publishedAt: new Date("2026-12-01T00:00:00Z") });
    await discardManyCommand(alice, { pack: PACK, items: `${old},${recent}` });

    expect(await offer(ALICE)).toMatchObject({ itemId: recent, title: "Recent", count: 2 });
  });
});

describe("listInbox", () => {
  it("gives the source of each item, and whether the item was added by hand", async () => {
    await addMany(1);
    await addMany(1, "manual");

    const { items: listed } = await listInbox(db, { packId: PACK, page: 1 });
    expect(listed.map(({ sourceId, manual }) => ({ sourceId, manual }))).toEqual(
      expect.arrayContaining([
        { sourceId: BLOG, manual: false },
        { sourceId: `${PACK}/manual`, manual: true },
      ]),
    );
  });
});
