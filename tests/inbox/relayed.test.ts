import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { listInbox } from "@/inbox/queries";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack } from "../helpers/inbox";

const PACK = "salesforce";

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  await addPack(db, PACK, [
    { key: "blog", name: "Zeta blog" },
    { key: "news", name: "Alpha news" },
    { key: "forum", name: "Beta forum" },
  ]);
});

afterEach(async () => {
  await closeTestDb(db);
});

describe("items relayed by several sources", () => {
  it("lists the names of the other sources that brought the link, in name order", async () => {
    const relayed = await addItem(db, PACK, { sourceKey: "blog", alsoSeenIn: [`${PACK}/news`, `${PACK}/forum`] });
    const alone = await addItem(db, PACK, { sourceKey: "blog" });

    const { items } = await listInbox(db, { packId: PACK, page: 1 });

    const byId = new Map(items.map((item) => [item.id, item]));
    expect(byId.get(relayed)?.alsoSeenIn).toEqual(["Alpha news", "Beta forum"]);
    expect(byId.get(alone)?.alsoSeenIn).toEqual([]);
  });

  it("ignores an id that is no longer a source", async () => {
    const itemId = await addItem(db, PACK, { sourceKey: "blog", alsoSeenIn: [`${PACK}/gone`, `${PACK}/news`] });

    const { items } = await listInbox(db, { packId: PACK, page: 1 });

    expect(items.find((item) => item.id === itemId)?.alsoSeenIn).toEqual(["Alpha news"]);
  });

  it("the relayed filter keeps only the items another source also brought, and counts them", async () => {
    const relayed = await addItem(db, PACK, { sourceKey: "blog", alsoSeenIn: [`${PACK}/news`] });
    await addItem(db, PACK, { sourceKey: "blog" });
    await addItem(db, PACK, { sourceKey: "news" });

    const view = await listInbox(db, { packId: PACK, page: 1, relayedOnly: true });

    expect(view.items.map((item) => item.id)).toEqual([relayed]);
    expect(view.shown).toBe(1);
    // The counts of the heading stay those of the whole inbox.
    expect(view.total).toBe(3);
  });

  it("combines with the search", async () => {
    await addItem(db, PACK, { sourceKey: "blog", title: "Flow release", alsoSeenIn: [`${PACK}/news`] });
    await addItem(db, PACK, { sourceKey: "blog", title: "Apex release", alsoSeenIn: [`${PACK}/news`] });
    await addItem(db, PACK, { sourceKey: "blog", title: "Flow tips" });

    const view = await listInbox(db, { packId: PACK, page: 1, relayedOnly: true, search: "flow" });

    expect(view.items.map((item) => item.title)).toEqual(["Flow release"]);
    expect(view.shown).toBe(1);
  });
});
