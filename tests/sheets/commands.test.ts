import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SessionUser } from "@/auth/session";
import { user } from "@/db/auth-schema";
import type { Db } from "@/db/client";
import { items, itemSheets } from "@/db/schema";
import { versionOf } from "@/drafts/version";
import { type CommandDeps, discardCommand } from "@/inbox/commands";
import { editSheetCommand, keepCommand, returnToInboxCommand } from "@/sheets/commands";
import { sheetFormFromSheet } from "@/sheets/form";
import type { RawSheetInput } from "@/sheets/input";
import { getSheet } from "@/sheets/queries";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack, addUser } from "../helpers/inbox";

// The pack made by `addPack` has a single axis, `components`.
const PACK = "salesforce";
const MEMBER: SessionUser = { id: "user-1", email: "member@example.com", name: "Member", handle: "member" };
const OTHER: SessionUser = { id: "user-2", email: "other@example.com", name: "Other", handle: "other" };

const SHEET: RawSheetInput = {
  summary: "What changed.\nWhy it matters.",
  summaryLang: "en",
  authorIdentity: "on",
  intention: "on",
  evidence: "on",
  impact: "high",
  impactNote: "Every component is affected.",
  axis: "components",
  tags: ["lwc", "release"],
  links: ["https://example.com/source"],
};

let db: Db;
let itemId: number;
let signedIn: CommandDeps;
let anonymous: CommandDeps;

beforeEach(async () => {
  db = await createTestDb();
  await addPack(db, PACK);
  await addUser(db, MEMBER.id);
  await addUser(db, OTHER.id);
  itemId = await addItem(db, PACK);
  signedIn = { db, getUser: async () => MEMBER };
  anonymous = { db, getUser: async () => null };
});

afterEach(async () => {
  await closeTestDb(db);
});

async function itemOf(id: number) {
  const [row] = await db.select().from(items).where(eq(items.id, id));
  return row;
}

async function sheets() {
  return db.select().from(itemSheets);
}

/** The version of the sheet that a page opened now would start from. */
async function seen(): Promise<string> {
  return versionOf(sheetFormFromSheet((await getSheet(db, itemId))!), false);
}

function keep(deps: CommandDeps = signedIn, sheet: RawSheetInput = SHEET, item: unknown = String(itemId), base?: string) {
  return keepCommand(deps, { item, base, sheet });
}

describe("keep", () => {
  it("retains a new item and writes its sheet, with the member as author", async () => {
    expect(await keep()).toEqual({ status: "done", itemId });

    const item = await itemOf(itemId);
    expect(item.state).toBe("retained");
    expect(item.decidedBy).toBe(MEMBER.id);
    expect(item.decidedAt).toBeInstanceOf(Date);

    expect(await getSheet(db, itemId)).toEqual({
      itemId,
      summary: "What changed.\nWhy it matters.",
      summaryLang: "en",
      authorIdentity: true,
      intention: true,
      freshness: false,
      evidence: true,
      crossChecked: false,
      relevance: false,
      impact: "high",
      impactNote: "Every component is affected.",
      axis: "components",
      tags: ["lwc", "release"],
      links: ["https://example.com/source"],
      authorId: MEMBER.id,
      createdAt: expect.any(Date),
      updatedAt: expect.any(Date),
      updatedBy: MEMBER.id,
    });
  });

  it("refuses a caller without a session, before reading the input", async () => {
    const before = await itemOf(itemId);

    expect(await keep(anonymous)).toEqual({ status: "forbidden" });
    expect(await keep(anonymous, {}, "not-an-id")).toEqual({ status: "forbidden" });

    expect(await itemOf(itemId)).toEqual(before);
    expect(await sheets()).toEqual([]);
  });

  it("refuses an invalid sheet with its error codes, and writes nothing", async () => {
    const result = await keep(signedIn, { ...SHEET, summary: "1\n2\n3\n4", axis: "elsewhere", links: ["javascript:x"] });

    expect(result).toEqual({
      status: "invalid",
      errors: { summary: "too_many_lines", axis: "unknown_axis", links: "unsafe" },
    });
    expect((await itemOf(itemId)).state).toBe("new");
    expect(await sheets()).toEqual([]);
  });

  it("checks the axis against the item's own pack", async () => {
    await addPack(db, "other");
    const elsewhere = await addItem(db, "other");
    // An axis that only the other pack has is refused for an item of the first pack.
    await db.execute(
      sql`update packs set config = jsonb_set(config, '{axes,0,id}', '"security"') where id = 'other'`,
    );

    expect(await keep(signedIn, { ...SHEET, axis: "security" }, String(elsewhere))).toEqual({
      status: "done",
      itemId: elsewhere,
    });
    expect(await keep(signedIn, { ...SHEET, axis: "security" })).toEqual({
      status: "invalid",
      errors: { axis: "unknown_axis" },
    });
  });

  it("rejects an item id that is not a positive integer", async () => {
    for (const bad of ["0", "-1", "abc", "", null, undefined, 1]) {
      expect(await keepCommand(signedIn, { item: bad, sheet: SHEET }), String(bad)).toEqual({ status: "invalid" });
    }
    expect(await sheets()).toEqual([]);
  });

  it("reports an unknown item as unchanged", async () => {
    expect(await keep(signedIn, SHEET, "999999")).toEqual({ status: "unchanged", itemId: 999999 });
    expect(await sheets()).toEqual([]);
  });

  it("leaves an item that is not new unchanged, and writes no sheet", async () => {
    for (const state of ["discarded", "filtered", "retained"] as const) {
      await db.update(items).set({ state, decidedBy: "user-9" }).where(eq(items.id, itemId));
      const before = await itemOf(itemId);

      expect(await keep(), state).toEqual({ status: "unchanged", itemId });

      expect(await itemOf(itemId)).toEqual(before);
      expect(await sheets()).toEqual([]);
    }
  });

  it("keeping again after a return to the inbox rewrites the earlier sheet", async () => {
    await keep();
    const first = await getSheet(db, itemId);
    await returnToInboxCommand(signedIn, { item: String(itemId) });

    const result = await keep({ db, getUser: async () => OTHER }, { ...SHEET, summary: "Second look.", impact: "low" }, undefined, await seen());

    expect(result).toEqual({ status: "done", itemId });
    expect((await itemOf(itemId)).decidedBy).toBe(OTHER.id);
    const second = await getSheet(db, itemId);
    expect(second).toMatchObject({ summary: "Second look.", impact: "low", authorId: MEMBER.id });
    expect(second?.createdAt).toEqual(first?.createdAt);
    expect(await sheets()).toHaveLength(1);
  });
});

describe("edit", () => {
  it("rewrites the sheet of a retained item and moves its update date", async () => {
    await keep();
    await db.update(itemSheets).set({ updatedAt: new Date("2026-01-01T00:00:00Z") });

    // Any member may edit, not only the author.
    const result = await editSheetCommand(
      { db, getUser: async () => OTHER },
      { item: String(itemId), base: await seen(), sheet: { ...SHEET, summary: "Corrected.", tags: [], crossChecked: "on" } },
    );

    expect(result).toEqual({ status: "done", itemId });
    const sheet = await getSheet(db, itemId);
    expect(sheet).toMatchObject({ summary: "Corrected.", tags: [], crossChecked: true, authorId: MEMBER.id });
    expect(sheet!.updatedAt.getTime()).toBeGreaterThan(new Date("2026-01-01T00:00:00Z").getTime());
    expect((await itemOf(itemId)).state).toBe("retained");
  });

  it("leaves the sheet of an item that is no longer retained unchanged", async () => {
    await keep();
    await returnToInboxCommand(signedIn, { item: String(itemId) });
    const before = await getSheet(db, itemId);

    const result = await editSheetCommand(signedIn, { item: String(itemId), sheet: { ...SHEET, summary: "Late." } });

    expect(result).toEqual({ status: "unchanged", itemId });
    expect(await getSheet(db, itemId)).toEqual(before);
  });

  it("reports a new item without a sheet as unchanged", async () => {
    expect(await editSheetCommand(signedIn, { item: String(itemId), sheet: SHEET })).toEqual({
      status: "unchanged",
      itemId,
    });
    expect(await sheets()).toEqual([]);
  });

  it("refuses a caller without a session and an invalid sheet", async () => {
    await keep();
    const before = await getSheet(db, itemId);

    expect(await editSheetCommand(anonymous, { item: String(itemId), sheet: SHEET })).toEqual({
      status: "forbidden",
    });
    expect(await editSheetCommand(signedIn, { item: String(itemId), sheet: { ...SHEET, impactNote: "" } })).toEqual({
      status: "invalid",
      errors: { impactNote: "required" },
    });
    expect(await getSheet(db, itemId)).toEqual(before);
  });
});

describe("return to the inbox", () => {
  it("puts a retained item back to new, clears the decision and keeps the sheet", async () => {
    await keep();
    const sheet = await getSheet(db, itemId);

    expect(await returnToInboxCommand(signedIn, { item: String(itemId) })).toEqual({ status: "done", itemId });

    const item = await itemOf(itemId);
    expect(item.state).toBe("new");
    expect(item.decidedBy).toBeNull();
    expect(item.decidedAt).toBeNull();
    expect(await getSheet(db, itemId)).toEqual(sheet);
  });

  it("leaves an item that is not retained unchanged", async () => {
    expect(await returnToInboxCommand(signedIn, { item: String(itemId) })).toEqual({ status: "unchanged", itemId });
    await discardCommand(signedIn, { item: String(itemId) });
    expect(await returnToInboxCommand(signedIn, { item: String(itemId) })).toEqual({ status: "unchanged", itemId });
    expect((await itemOf(itemId)).state).toBe("discarded");
  });

  it("refuses a caller without a session", async () => {
    await keep();

    expect(await returnToInboxCommand(anonymous, { item: String(itemId) })).toEqual({ status: "forbidden" });
    expect((await itemOf(itemId)).state).toBe("retained");
  });
});

describe("sheet lifetime", () => {
  it("is removed with its item", async () => {
    await keep();

    await db.delete(items).where(eq(items.id, itemId));

    expect(await sheets()).toEqual([]);
  });

  it("keeps the sheet when its author's account is deleted, with no author", async () => {
    await keep();

    await db.delete(user).where(eq(user.id, MEMBER.id));

    expect(await getSheet(db, itemId)).toMatchObject({ authorId: null, summary: "What changed.\nWhy it matters." });
  });

  it("getSheet returns null for an item without a sheet", async () => {
    expect(await getSheet(db, itemId)).toBeNull();
    expect(await getSheet(db, 999999)).toBeNull();
  });
});

describe("keep and discard at the same time", () => {
  it("exactly one wins and the item and its sheet agree", async () => {
    for (let round = 0; round < 5; round += 1) {
      const id = await addItem(db, PACK);

      const [kept, discarded] = await Promise.all([
        keep(signedIn, SHEET, String(id)),
        discardCommand({ db, getUser: async () => OTHER }, { item: String(id) }),
      ]);

      expect([kept.status, discarded.status].sort()).toEqual(["done", "unchanged"]);
      const item = await itemOf(id);
      const sheet = await getSheet(db, id);
      if (kept.status === "done") {
        expect(item).toMatchObject({ state: "retained", decidedBy: MEMBER.id });
        expect(sheet).not.toBeNull();
      } else {
        expect(item).toMatchObject({ state: "discarded", decidedBy: OTHER.id });
        expect(sheet).toBeNull();
      }
    }
  });

  it("a keep that runs after a discard wins nothing", async () => {
    // The discard is started first: the keep's state change must then find the item no longer new.
    const discard = discardCommand({ db, getUser: async () => OTHER }, { item: String(itemId) });
    const kept = keep();

    expect(await discard).toEqual({ status: "done", itemId });
    expect(await kept).toEqual({ status: "unchanged", itemId });
    expect((await itemOf(itemId)).state).toBe("discarded");
    expect(await sheets()).toEqual([]);
  });
});
