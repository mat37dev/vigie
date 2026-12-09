import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/auth/session";
import type { Db } from "@/db/client";
import { items } from "@/db/schema";
import { addManualCommand, fillTitleCommand } from "@/manual/commands";
import type { RawManualInput } from "@/manual/input";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addPack, addUser } from "../helpers/inbox";

const ALICE: SessionUser = { id: "alice", email: "alice@example.com", name: "Alice", handle: "alice" };
const NOW = new Date("2026-12-08T12:00:00Z");

const RAW: RawManualInput = {
  url: "https://example.com/post",
  title: "A post",
  sourceLabel: "LinkedIn",
  lang: "en",
  pack: "sf",
  axis: "",
};

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  await addPack(db, "sf");
  await addUser(db, "alice");
});

afterEach(async () => {
  await closeTestDb(db);
});

/** A database that fails on any use, to show a command reads nothing. */
const untouchable = new Proxy({} as Db, {
  get() {
    throw new Error("the database was used");
  },
});

describe("addManualCommand", () => {
  it("refuses an anonymous caller before reading anything", async () => {
    expect(await addManualCommand({ db: untouchable, getUser: async () => null }, RAW)).toEqual({ status: "forbidden" });
  });

  it("returns the error codes of a wrong item, checked against the stored packs", async () => {
    const result = await addManualCommand({ db, getUser: async () => ALICE }, { ...RAW, url: "javascript:x", pack: "web" });
    expect(result).toEqual({ status: "invalid", errors: { url: "unsafe", pack: "invalid" } });
    const wrongAxis = await addManualCommand({ db, getUser: async () => ALICE }, { ...RAW, axis: "security" });
    expect(wrongAxis).toEqual({ status: "invalid", errors: { axis: "unknown_axis" } });
  });

  it("adds the item for the member", async () => {
    const result = await addManualCommand({ db, getUser: async () => ALICE }, { ...RAW, axis: "components" }, NOW);
    expect(result.status).toBe("added");
    const [row] = await db.select().from(items);
    expect(row).toMatchObject({ addedBy: "alice", sourceLabel: "LinkedIn", axes: ["components"], collectedAt: NOW });
  });

  it("reports a duplicate", async () => {
    const first = await addManualCommand({ db, getUser: async () => ALICE }, RAW);
    const second = await addManualCommand({ db, getUser: async () => ALICE }, { ...RAW, url: "https://example.com/post/" });
    expect(first.status).toBe("added");
    expect(second).toEqual({ status: "duplicate", itemId: first.status === "added" ? first.itemId : -1, state: "new" });
  });
});

describe("fillTitleCommand", () => {
  it("refuses an anonymous caller without requesting the page", async () => {
    const fetchTitle = vi.fn(async () => "Title");
    expect(await fillTitleCommand({ getUser: async () => null, fetchTitle }, RAW)).toEqual({ status: "forbidden" });
    expect(fetchTitle).not.toHaveBeenCalled();
  });

  it("refuses a wrong link without requesting it", async () => {
    const fetchTitle = vi.fn(async () => "Title");
    expect(await fillTitleCommand({ getUser: async () => ALICE, fetchTitle }, { url: "file:///etc/passwd" })).toEqual({
      status: "invalid",
      errors: { url: "unsafe" },
    });
    expect(await fillTitleCommand({ getUser: async () => ALICE, fetchTitle }, {})).toEqual({
      status: "invalid",
      errors: { url: "required" },
    });
    expect(fetchTitle).not.toHaveBeenCalled();
  });

  it("gives the title read from the page, or says it could not be read", async () => {
    const fetchTitle = vi.fn(async (url: string) => (url.endsWith("/post") ? "Read title" : null));
    expect(await fillTitleCommand({ getUser: async () => ALICE, fetchTitle }, { url: " https://example.com/post " })).toEqual({
      status: "title",
      title: "Read title",
    });
    expect(fetchTitle).toHaveBeenCalledWith("https://example.com/post");
    expect(await fillTitleCommand({ getUser: async () => ALICE, fetchTitle }, { url: "https://example.com/other" })).toEqual({
      status: "title_failed",
    });
  });
});
