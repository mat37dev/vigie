import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { itemReads } from "@/db/schema";
import { inboxPath, parseFormat } from "@/inbox/params";
import { INBOX_PAGE_SIZE, listInbox } from "@/inbox/queries";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack, addUser } from "../helpers/inbox";

const PACK = "design-web";

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  await addPack(db, PACK);
});

afterEach(async () => {
  await closeTestDb(db);
});

describe("the format of inbox items", () => {
  it("gives each item its format, an article by default", async () => {
    const video = await addItem(db, PACK, { format: "video" });
    const post = await addItem(db, PACK);

    const { items } = await listInbox(db, { packId: PACK, page: 1 });

    const byId = new Map(items.map((item) => [item.id, item.format]));
    expect(byId.get(video)).toBe("video");
    expect(byId.get(post)).toBe("article");
  });

  it("keeps only the chosen format, and counts the view by format before that choice", async () => {
    const video = await addItem(db, PACK, { format: "video" });
    await addItem(db, PACK, { format: "podcast" });
    await addItem(db, PACK);
    await addItem(db, PACK);
    await addItem(db, PACK, { format: "video", state: "discarded" });

    const result = await listInbox(db, { packId: PACK, page: 1, format: "video" });

    expect(result.items.map((item) => item.id)).toEqual([video]);
    expect(result.shown).toBe(1);
    expect(result.total).toBe(4);
    expect(result.formats).toEqual({ article: 2, video: 1, podcast: 1 });
  });

  it("counts the formats within the other filters", async () => {
    await addUser(db, "alice");
    const readVideo = await addItem(db, PACK, { format: "video" });
    await addItem(db, PACK, { format: "video" });
    await addItem(db, PACK, { title: "Grid layout news" });
    await db.insert(itemReads).values({ itemId: readVideo, userId: "alice" });

    const unread = await listInbox(db, { packId: PACK, page: 1, readerId: "alice", unreadOnly: true });
    expect(unread.formats).toEqual({ article: 1, video: 1 });

    const searched = await listInbox(db, { packId: PACK, page: 1, search: "grid" });
    expect(searched.formats).toEqual({ article: 1 });
  });

  it("pages through the chosen format only", async () => {
    for (let index = 0; index < INBOX_PAGE_SIZE + 1; index += 1) {
      await addItem(db, PACK, { format: "podcast" });
    }
    await addItem(db, PACK);

    const second = await listInbox(db, { packId: PACK, page: 2, format: "podcast" });

    expect(second.items).toHaveLength(1);
    expect(second.items[0].format).toBe("podcast");
    expect(second.shown).toBe(INBOX_PAGE_SIZE + 1);
  });
});

describe("the format in the inbox address", () => {
  it("reads only a known format", () => {
    expect(parseFormat("video")).toBe("video");
    expect(parseFormat("videos")).toBeUndefined();
    expect(parseFormat(undefined)).toBeUndefined();
  });

  it("writes the format into the path, with the other filters", () => {
    expect(inboxPath("fr", { pack: PACK, format: "podcast", unread: true })).toBe(
      "/fr/app/inbox?pack=design-web&unread=1&format=podcast",
    );
    expect(inboxPath("fr", { pack: PACK })).toBe("/fr/app/inbox?pack=design-web");
  });
});
