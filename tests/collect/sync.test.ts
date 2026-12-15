import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { syncPacks } from "@/collect/sync";
import type { Db } from "@/db/client";
import { items, packs, sources } from "@/db/schema";
import { closeTestDb, createTestDb } from "../helpers/db";
import { makePack, makeSource } from "../helpers/packs";

const T1 = new Date("2026-12-01T10:00:00Z");
const T2 = new Date("2026-12-08T10:00:00Z");

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
});

afterEach(async () => {
  await closeTestDb(db);
});

async function sourceRow(id: string) {
  const [row] = await db.select().from(sources).where(eq(sources.id, id));
  return row;
}

describe("syncPacks", () => {
  it("writes each pack and each source", async () => {
    const pack = makePack("sf", [makeSource("a"), makeSource("b", { lang: "fr" })]);
    await syncPacks(db, [pack], T1);

    const [stored] = await db.select().from(packs);
    expect(stored.id).toBe("sf");
    expect(stored.config).toEqual(pack.config);
    expect(stored.syncedAt).toEqual(T1);

    const a = await sourceRow("sf/a");
    expect(a).toMatchObject({ packId: "sf", key: "a", lang: "en", removedAt: null, firstSeenAt: T1 });
    expect((await sourceRow("sf/b")).lang).toBe("fr");
  });

  it("stores whether each source feeds the official feed, and follows a change of the flag", async () => {
    const official = makeSource("blog", { category: "official" });
    const press = makeSource("press", { category: "press" });
    const channel = makeSource("channel", { category: "video-podcast", showcase: true });
    await syncPacks(db, [makePack("sf", [official, press, channel])], T1);
    expect((await sourceRow("sf/blog")).showcase).toBe(true);
    expect((await sourceRow("sf/press")).showcase).toBe(false);
    expect((await sourceRow("sf/channel")).showcase).toBe(true);

    await syncPacks(db, [makePack("sf", [{ ...official, showcase: false }, press, channel])], T2);
    expect((await sourceRow("sf/blog")).showcase).toBe(false);
  });

  it("refreshes the fields of an existing source and keeps its first_seen_at", async () => {
    await syncPacks(db, [makePack("sf", [makeSource("a")])], T1);
    const changed = makeSource("a", {
      name: "Renamed",
      url: "https://new.example.com/feed.xml",
      lang: "fr",
      category: "experts",
      method: "push",
      owner: "other-owner",
      filter: "all",
    });
    await syncPacks(db, [makePack("sf", [changed])], T2);

    const row = await sourceRow("sf/a");
    expect(row).toMatchObject({
      name: "Renamed",
      url: "https://new.example.com/feed.xml",
      type: "rss",
      lang: "fr",
      category: "experts",
      method: "push",
      owner: "other-owner",
      filter: "all",
      firstSeenAt: T1,
    });
    const [stored] = await db.select().from(packs);
    expect(stored.syncedAt).toEqual(T2);
  });

  it("sync marks a source removed from the files and keeps its items", async () => {
    await syncPacks(db, [makePack("sf", [makeSource("a"), makeSource("b")])], T1);
    await db.insert(items).values({
      packId: "sf",
      sourceId: "sf/b",
      url: "https://b.example.com/x",
      urlHash: "hash-b",
      title: "Title",
      excerpt: "",
      lang: "en",
    });

    await syncPacks(db, [makePack("sf", [makeSource("a")])], T2);

    const b = await sourceRow("sf/b");
    expect(b.removedAt).toEqual(T2);
    expect(b.name).toBe("Source b");
    expect((await sourceRow("sf/a")).removedAt).toBeNull();
    expect(await db.select().from(items)).toHaveLength(1);
  });

  it("does not move the removal date of a source that is already removed", async () => {
    await syncPacks(db, [makePack("sf", [makeSource("a")])], T1);
    await syncPacks(db, [makePack("sf", [])], T2);
    await syncPacks(db, [makePack("sf", [])], new Date("2026-12-09T10:00:00Z"));
    expect((await sourceRow("sf/a")).removedAt).toEqual(T2);
  });

  it("a source that comes back loses its removal date", async () => {
    await syncPacks(db, [makePack("sf", [makeSource("a")])], T1);
    await syncPacks(db, [makePack("sf", [])], T2);
    await syncPacks(db, [makePack("sf", [makeSource("a")])], new Date("2026-12-09T10:00:00Z"));
    expect((await sourceRow("sf/a")).removedAt).toBeNull();
  });

  it("never marks the source of the items added by hand removed, though it is in no file", async () => {
    await syncPacks(db, [makePack("sf", [makeSource("a")])], T1);
    await db.insert(sources).values({
      id: "sf/manual",
      packId: "sf",
      key: "manual",
      name: "Manual",
      url: "",
      type: "manual",
      lang: "fr",
      category: "search",
      method: "pull",
      owner: "",
      filter: "all",
    });

    await syncPacks(db, [makePack("sf", [makeSource("a")])], T2);
    await syncPacks(db, [makePack("sf", [])], new Date("2026-12-09T10:00:00Z"));

    expect((await sourceRow("sf/manual")).removedAt).toBeNull();
    expect((await sourceRow("sf/a")).removedAt).not.toBeNull();
  });

  it("archives a pack absent from the files, marks its sources removed and keeps its data", async () => {
    await syncPacks(db, [makePack("sf", [makeSource("a")]), makePack("other", [makeSource("x")])], T1);
    await db.insert(items).values({
      packId: "other",
      sourceId: "other/x",
      url: "https://ex.com/1",
      urlHash: "h1",
      title: "Still there",
      excerpt: "",
      lang: "en",
    });

    const result = await syncPacks(db, [makePack("sf", [makeSource("a")])], T2);

    expect(result).toEqual({ archived: ["other"], restored: [] });
    const rows = await db.select().from(packs);
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.id === "other")?.archivedAt).toEqual(T2);
    expect(rows.find((row) => row.id === "sf")?.archivedAt).toBeNull();
    expect((await sourceRow("other/x")).removedAt).toEqual(T2);
    expect(await db.select().from(items)).toHaveLength(1);
  });

  it("does not move the date of a pack already archived", async () => {
    await syncPacks(db, [makePack("sf", [makeSource("a")]), makePack("other", [makeSource("x")])], T1);
    await syncPacks(db, [makePack("sf", [makeSource("a")])], T1);
    const result = await syncPacks(db, [makePack("sf", [makeSource("a")])], T2);

    expect(result.archived).toEqual([]);
    expect((await db.select().from(packs).where(eq(packs.id, "other")))[0].archivedAt).toEqual(T1);
  });

  it("restores a pack that comes back, with its sources", async () => {
    await syncPacks(db, [makePack("sf", [makeSource("a")]), makePack("other", [makeSource("x")])], T1);
    await syncPacks(db, [makePack("sf", [makeSource("a")])], T1);

    const result = await syncPacks(db, [makePack("sf", [makeSource("a")]), makePack("other", [makeSource("x")])], T2);

    expect(result).toEqual({ archived: [], restored: ["other"] });
    expect((await db.select().from(packs).where(eq(packs.id, "other")))[0].archivedAt).toBeNull();
    expect((await sourceRow("other/x")).removedAt).toBeNull();
  });

  it("archives nothing when no pack is given, which is a mistake rather than a wish", async () => {
    await syncPacks(db, [makePack("sf", [makeSource("a")])], T1);

    expect(await syncPacks(db, [], T2)).toEqual({ archived: [], restored: [] });
    expect((await db.select().from(packs))[0].archivedAt).toBeNull();
    expect((await sourceRow("sf/a")).removedAt).toBeNull();
  });
});
