import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createArticleCommand, saveArticleCommand } from "@/articles/commands";
import { type ArticleFormValues, articleFormOf } from "@/articles/form";
import { getArticle, getPublishedArticle } from "@/articles/queries";
import type { SessionUser } from "@/auth/session";
import { user } from "@/db/auth-schema";
import type { Db } from "@/db/client";
import { articles, digests, items, itemSheets } from "@/db/schema";
import { saveDigestCommand, startDigestCommand } from "@/digests/commands";
import { type DigestFormValues, digestFormOf } from "@/digests/form";
import { getDigest, getPublishedDigest } from "@/digests/queries";
import { overwrites, parseBase } from "@/drafts/conflict";
import { versionOf } from "@/drafts/version";
import { discardItem } from "@/inbox/queries";
import { getPublicItem } from "@/public/queries";
import { answerReview, requestReview } from "@/reviews/queries";
import { editSheetCommand, keepCommand, returnToInboxCommand } from "@/sheets/commands";
import { emptySheetForm, sheetFormFromSheet } from "@/sheets/form";
import type { RawSheetInput } from "@/sheets/input";
import { getSheet } from "@/sheets/queries";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack, addUser } from "../helpers/inbox";

const PACK = "salesforce";
const ADA: SessionUser = { id: "ada", email: "ada@example.com", name: "Member ada", handle: "ada" };
const BOB: SessionUser = { id: "bob", email: "bob@example.com", name: "Member bob", handle: "bob" };
const NOW = new Date("2026-12-09T09:00:00Z");

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  await addPack(db, PACK);
  await addUser(db, "ada");
  await addUser(db, "bob");
});

afterEach(async () => {
  await closeTestDb(db);
});

const deps = (member: SessionUser) => ({ db, getUser: async () => member, now: () => NOW });

const SHEET: RawSheetInput = { summary: "What changed.", summaryLang: "en", impact: "low", impactNote: "Why.", axis: "components" };

/** The version a page opened now would start from. */
const articleBase = async (id: number) => {
  const article = (await getArticle(db, id))!;
  const published = article.state === "published";
  return versionOf(articleFormOf({ ...article, itemIds: article.items.map((item) => item.id) }, published), published);
};
const digestBase = async (id: number) => {
  const digest = (await getDigest(db, id))!;
  return versionOf(digestFormOf({ ...digest, itemIds: digest.items.map((item) => item.id) }), digest.state === "published");
};
const sheetBase = async (id: number) => {
  const sheet = await getSheet(db, id);
  return versionOf(sheet ? sheetFormFromSheet(sheet) : emptySheetForm("en"), false);
};

async function newArticle(): Promise<number> {
  const result = await createArticleCommand(deps(ADA), { pack: PACK, title: "Agents", lang: "en" });
  if (result.status !== "done") throw new Error(result.status);
  return result.articleId;
}

const saveArticle = (member: SessionUser, id: number, base: unknown, values: Partial<ArticleFormValues>, publish = false) =>
  saveArticleCommand(deps(member), {
    article: String(id),
    base,
    publish,
    fields: { title: "Agents", slug: "agents", body: "", lang: "en", items: [], ...values },
  });

const saveDigest = (member: SessionUser, id: number, base: unknown, values: Partial<DigestFormValues>, options: { publish?: boolean; replaces?: boolean } = {}) =>
  saveDigestCommand(deps(member), {
    digest: String(id),
    base,
    publish: false,
    fields: { title: "The week", body: "", lang: "en", items: [], ...values },
    ...options,
  });

const keep = (member: SessionUser, id: number, base: unknown, values: RawSheetInput = {}) =>
  keepCommand(deps(member), { item: String(id), base, sheet: { ...SHEET, ...values } });
const edit = (member: SessionUser, id: number, base: unknown, values: RawSheetInput = {}) =>
  editSheetCommand(deps(member), { item: String(id), base, sheet: { ...SHEET, ...values } });

describe("overwrites", () => {
  it("only stops a save over an unseen version of someone else, or of nobody known", () => {
    const stored = { version: "b-2", updatedBy: "bob" };

    expect(overwrites({ userId: "ada", base: "a-1" }, stored)).toBe(true);
    expect(overwrites({ userId: "ada", base: null }, stored)).toBe(true);
    expect(overwrites({ userId: "ada", base: "a-1" }, { ...stored, updatedBy: null })).toBe(true);
    expect(overwrites({ userId: "ada", base: "b-2" }, stored)).toBe(false);
    expect(overwrites({ userId: "bob", base: "a-1" }, stored)).toBe(false);
  });
});

describe("parseBase", () => {
  it("reads what versionOf writes, and nothing else", () => {
    for (const body of ["", "x", "é\n".repeat(60_000)]) {
      const version = versionOf({ body }, true);
      expect(parseBase(version)).toBe(version);
    }
    for (const value of [null, undefined, "", "a", "a-", "A-1", 1, "a-1 ", "x".repeat(40)]) expect(parseBase(value)).toBeNull();
  });
});

describe("an article", () => {
  it("is not overwritten by a member who has not seen the last version, and says whose it is", async () => {
    const id = await newArticle();
    const base = await articleBase(id);
    expect(await saveArticle(BOB, id, base, { body: "From Bob." })).toMatchObject({ status: "done" });

    const refused = await saveArticle(ADA, id, base, { body: "From Ada." });

    expect(refused).toEqual({
      status: "conflict",
      articleId: id,
      conflict: {
        version: await articleBase(id),
        savedBy: "Member bob",
        savedAt: NOW,
        published: false,
        saved: { title: "Agents", slug: "agents", body: "From Bob.", lang: "en", items: [] },
      },
    });
    expect((await getArticle(db, id))?.body).toBe("From Bob.");
  });

  it("is replaced from the version shown, and from no later one", async () => {
    const id = await newArticle();
    const base = await articleBase(id);
    await saveArticle(BOB, id, base, { body: "From Bob." });
    const refused = await saveArticle(ADA, id, base, { body: "From Ada." });
    const shown = refused.status === "conflict" ? refused.conflict.version : "";

    await saveArticle(BOB, id, shown, { body: "From Bob again." });
    expect(await saveArticle(ADA, id, shown, { body: "From Ada." })).toMatchObject({ status: "conflict", conflict: { saved: { body: "From Bob again." } } });

    expect(await saveArticle(ADA, id, await articleBase(id), { body: "From Ada." })).toMatchObject({ status: "done" });
    expect((await getArticle(db, id))?.body).toBe("From Ada.");
  });

  it("gives with each save the version the next one starts from", async () => {
    const id = await newArticle();
    // The address left empty is completed, the line ends and the outer spaces are not kept.
    const first = await saveArticle(ADA, id, await articleBase(id), { body: " One\r\nTwo ", slug: "", title: "New title" });
    expect(first).toMatchObject({ status: "done", slug: "new-title", version: await articleBase(id) });
    const same = await saveArticle(ADA, id, null, { body: "One\nTwo", slug: "new-title", title: "New title" });
    expect(same).toMatchObject({ status: "unchanged", version: await articleBase(id) });
    const published = await saveArticle(ADA, id, await articleBase(id), { body: "One", slug: "new-title", title: "New title" }, true);
    expect(published).toMatchObject({ outcome: "published", version: await articleBase(id) });
  });

  it("never stops a member alone, even from a second tab or after a lost answer", async () => {
    const id = await newArticle();
    const base = await articleBase(id);
    for (const body of ["One.", "Two.", "Three."]) expect(await saveArticle(ADA, id, base, { body })).toMatchObject({ status: "done" });
  });

  it("is no conflict when both wrote the same, and is published all the same", async () => {
    const id = await newArticle();
    const base = await articleBase(id);
    await saveArticle(BOB, id, base, { body: "The same." });

    expect(await saveArticle(ADA, id, base, { body: "The same." })).toMatchObject({ status: "unchanged" });
    expect(await saveArticle(ADA, id, base, { body: "The same." }, true)).toMatchObject({ status: "done", outcome: "published" });
  });

  it("is neither published nor corrected from an older version", async () => {
    const id = await newArticle();
    const base = await articleBase(id);
    await saveArticle(BOB, id, base, { body: "From Bob." });
    expect(await saveArticle(ADA, id, base, { body: "From Ada." }, true)).toMatchObject({ status: "conflict" });
    expect((await getArticle(db, id))?.state).toBe("draft");

    // Published by the other one, without a change to the text: a save would now be a public correction.
    const draft = await articleBase(id);
    await saveArticle(BOB, id, draft, { body: "From Bob." }, true);
    expect(await saveArticle(ADA, id, draft, { body: "From Ada." })).toMatchObject({
      status: "conflict",
      conflict: { published: true, saved: { slug: null, body: "From Bob." } },
    });
    expect((await getArticle(db, id))?.correctedAt).toBeNull();
  });

  it("stops a change of address alone", async () => {
    const id = await newArticle();
    const base = await articleBase(id);
    await saveArticle(BOB, id, base, { slug: "from-bob" });

    expect(await saveArticle(ADA, id, base, { slug: "from-ada" })).toMatchObject({ status: "conflict", conflict: { saved: { slug: "from-bob" } } });
  });

  it("is a conflict of another member when nobody knows who saved it", async () => {
    const id = await newArticle();
    const base = await articleBase(id);
    await saveArticle(BOB, id, base, { body: "From Bob." });
    await db.delete(user).where(eq(user.id, "bob"));

    expect(await saveArticle(ADA, id, base, { body: "From Ada." })).toMatchObject({ status: "conflict", conflict: { savedBy: null } });
  });
});

describe("a digest", () => {
  async function newDigest(itemCount = 0): Promise<{ id: number; itemIds: string[] }> {
    const itemIds: string[] = [];
    for (let index = 0; index < itemCount; index += 1) {
      const itemId = await addItem(db, PACK);
      await keep(ADA, itemId, null);
      await db.update(items).set({ decidedAt: new Date(NOW.getTime() - (itemCount - index) * 1000) }).where(eq(items.id, itemId));
      itemIds.push(String(itemId));
    }
    const result = await startDigestCommand(
      { ...deps(ADA), origin: "https://example.com", draftTexts: async () => ({ title: "The week", empty: "" }) },
      { pack: PACK, lang: "en" },
    );
    if (result.status !== "done") throw new Error(result.status);
    return { id: result.digestId, itemIds };
  }

  it("is not overwritten, published nor corrected from an older version", async () => {
    const { id } = await newDigest();
    const base = await digestBase(id);
    expect(await saveDigest(BOB, id, base, { body: "From Bob." })).toMatchObject({ status: "done", version: await digestBase(id) });

    for (const publish of [false, true]) {
      expect(await saveDigest(ADA, id, base, { body: "From Ada." }, { publish })).toMatchObject({
        status: "conflict",
        digestId: id,
        conflict: { version: await digestBase(id), savedBy: "Member bob", savedAt: NOW, published: false, saved: { body: "From Bob." } },
      });
    }
    const draft = await digestBase(id);
    await saveDigest(BOB, id, draft, { body: "From Bob." }, { publish: true });
    expect(await saveDigest(ADA, id, draft, { body: "From Ada." })).toMatchObject({ status: "conflict", conflict: { published: true } });
    expect(await saveDigest(ADA, id, draft, { body: "From Bob." })).toMatchObject({ status: "unchanged" });

    expect(await saveDigest(ADA, id, await digestBase(id), { body: "From Ada." })).toMatchObject({ status: "done", outcome: "corrected" });
  });

  it("never stops a member alone", async () => {
    const { id } = await newDigest();
    const base = await digestBase(id);
    for (const body of ["One.", "Two."]) expect(await saveDigest(ADA, id, base, { body })).toMatchObject({ status: "done" });
  });

  it("can have back the items another member removed, when the member replaces their version", async () => {
    const { id, itemIds } = await newDigest(3);
    const [a, b, c] = itemIds;
    const base = await digestBase(id);
    const body = (await getDigest(db, id))!.body;
    expect(await saveDigest(BOB, id, base, { body, items: [c] })).toMatchObject({ status: "done" });

    // A conflict, not an unknown item: the member has not seen that it was removed.
    const mine = { body, items: [b, c, a] };
    expect(await saveDigest(ADA, id, base, mine)).toMatchObject({ status: "conflict", conflict: { saved: { items: [c] } } });
    const shown = await digestBase(id);
    expect(await saveDigest(ADA, id, shown, mine)).toMatchObject({ status: "invalid", errors: { items: "invalid" } });

    const replaced = await saveDigest(ADA, id, shown, mine, { replaces: true });
    expect(replaced).toMatchObject({ status: "done", version: await digestBase(id) });
    expect((await getDigest(db, id))?.items.map((item) => String(item.id))).toEqual(mine.items);
  });

  it("does not take back an item that is no longer kept", async () => {
    const { id, itemIds } = await newDigest(2);
    await saveDigest(BOB, id, await digestBase(id), { items: [itemIds[0]] });
    await returnToInboxCommand(deps(BOB), { item: itemIds[1] });

    expect(await saveDigest(ADA, id, await digestBase(id), { items: itemIds }, { replaces: true })).toMatchObject({ status: "invalid" });
  });
});

describe("a sheet", () => {
  it("is not overwritten by a member who has not seen the last version", async () => {
    const id = await addItem(db, PACK);
    await keep(ADA, id, await sheetBase(id));
    const base = await sheetBase(id);
    expect(await edit(BOB, id, base, { summary: "From Bob.", tags: ["lwc", "release"] })).toEqual({ status: "done", itemId: id });

    const refused = await edit(ADA, id, base, { summary: "From Ada." });
    expect(refused).toMatchObject({
      status: "conflict",
      itemId: id,
      conflict: { version: await sheetBase(id), savedBy: "Member bob", saved: { summary: "From Bob.", tags: "lwc, release" } },
    });
    expect((await getSheet(db, id))?.summary).toBe("From Bob.");

    expect(await edit(ADA, id, await sheetBase(id), { summary: "From Ada." })).toEqual({ status: "done", itemId: id });
  });

  it("written first by two members at the same time keeps the first one, and the second chooses", async () => {
    const id = await addItem(db, PACK);
    const base = await sheetBase(id);

    const results = await Promise.all([keep(ADA, id, base, { summary: "From Ada." }), keep(BOB, id, base, { summary: "From Bob." })]);

    expect(results.map((result) => result.status).sort()).toEqual(["conflict", "done"]);
    const winner = results[0].status === "done" ? ADA : BOB;
    const loser = winner === ADA ? BOB : ADA;
    expect(await getSheet(db, id)).toMatchObject({ summary: winner === ADA ? "From Ada." : "From Bob.", authorId: winner.id, updatedBy: winner.id });

    // The item is kept now: replacing is an edit, which leaves the first author and who kept it.
    expect(await edit(loser, id, await sheetBase(id), { summary: "Chosen." })).toEqual({ status: "done", itemId: id });
    expect(await getSheet(db, id)).toMatchObject({ summary: "Chosen.", authorId: winner.id, updatedBy: loser.id });
    expect((await db.select().from(items).where(eq(items.id, id)))[0].decidedBy).toBe(winner.id);
  });

  it("left by an earlier keep is not overwritten unseen when the item is kept again", async () => {
    const id = await addItem(db, PACK);
    const empty = await sheetBase(id);
    await keep(BOB, id, empty, { summary: "From Bob." });
    await returnToInboxCommand(deps(BOB), { item: String(id) });

    expect(await keep(ADA, id, empty, { summary: "From Ada." })).toMatchObject({ status: "conflict" });
    expect((await db.select().from(items).where(eq(items.id, id)))[0].state).toBe("new");
    expect(await keep(ADA, id, await sheetBase(id), { summary: "From Ada." })).toEqual({ status: "done", itemId: id });
  });

  it("is no conflict for a member alone, nor when both wrote the same", async () => {
    const id = await addItem(db, PACK);
    const base = await sheetBase(id);
    await keep(ADA, id, base);
    expect(await edit(ADA, id, base, { summary: "One." })).toMatchObject({ status: "done" });
    expect(await edit(ADA, id, base, { summary: "Two." })).toMatchObject({ status: "done" });
    expect(await edit(BOB, id, base, { summary: "Two." })).toMatchObject({ status: "done" });
  });

  it("is out of reach once the item left the kept ones, which is no conflict", async () => {
    const id = await addItem(db, PACK);
    const base = await sheetBase(id);
    await keep(BOB, id, base);
    await returnToInboxCommand(deps(BOB), { item: String(id) });
    expect(await edit(ADA, id, base, { summary: "From Ada." })).toEqual({ status: "unchanged", itemId: id });
    await discardItem(db, id, "bob");
    expect(await keep(ADA, id, base, { summary: "From Ada." })).toEqual({ status: "unchanged", itemId: id });
    expect((await getSheet(db, id))?.summary).toBe("What changed.");
  });

  it("keeps its version through a review and a return to the inbox, which do not touch it", async () => {
    const id = await addItem(db, PACK);
    await keep(ADA, id, null);
    const before = await getSheet(db, id);
    await requestReview(db, id, "ada", "A look?");
    const [{ id: reviewId }] = await db.query.sheetReviews.findMany();
    await answerReview(db, { itemId: id, reviewId, userId: "bob", note: "Fine." });
    await returnToInboxCommand(deps(BOB), { item: String(id) });

    expect(await getSheet(db, id)).toEqual(before);
  });
});

describe("who saved last", () => {
  it("is recorded at each save, and never reaches a public page", async () => {
    const itemId = await addItem(db, PACK);
    await keep(ADA, itemId, null);
    await edit(BOB, itemId, await sheetBase(itemId), { summary: "Checked." });
    const id = await newArticle();
    expect((await db.select().from(articles))[0].updatedBy).toBe("ada");
    await saveArticle(BOB, id, await articleBase(id), { body: "Text.", items: [String(itemId)] }, true);
    const started = await startDigestCommand(
      { ...deps(ADA), origin: "https://example.com", draftTexts: async () => ({ title: "The week", empty: "" }) },
      { pack: PACK, lang: "en" },
    );
    const digestId = started.status === "done" ? started.digestId : 0;
    await saveDigest(BOB, digestId, await digestBase(digestId), { body: "Text." }, { publish: true });
    const [digest] = await db.select().from(digests);

    expect((await db.select().from(articles))[0].updatedBy).toBe("bob");
    expect(digest.updatedBy).toBe("bob");
    expect((await db.select().from(itemSheets))[0].updatedBy).toBe("bob");
    const shown = [
      await getPublishedArticle(db, PACK, "agents"),
      await getPublishedDigest(db, PACK, digest.week, "en"),
      await getPublicItem(db, itemId),
    ];
    for (const page of shown) {
      expect(page).not.toBeNull();
      expect(JSON.stringify(page)).not.toMatch(/bob|updatedBy/i);
    }
  });
});
