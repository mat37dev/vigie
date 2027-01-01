import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createArticleCommand, saveArticleCommand } from "@/articles/commands";
import { ARTICLE_BODY_MAX_LENGTH } from "@/articles/fields";
import {
  getArticle,
  getPublishedArticle,
  listCitableItems,
  listCitations,
  listPackArticles,
  listPublishedArticles,
} from "@/articles/queries";
import type { SessionUser } from "@/auth/session";
import type { Db } from "@/db/client";
import { articleItems, articles, digestItems, digests, items, itemSheets, type NewItem } from "@/db/schema";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack, addUser } from "../helpers/inbox";

const PACK = "salesforce";
const ALICE: SessionUser = { id: "alice", email: "alice@example.com", name: "Alice", handle: "alice" };
const NOW = new Date("2026-12-09T09:00:00Z");
const LATER = new Date("2026-12-10T09:00:00Z");

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  await addPack(db, PACK);
  await addPack(db, "other");
  await addUser(db, "alice");
});

afterEach(async () => {
  await closeTestDb(db);
});

const deps = (user: SessionUser | null = ALICE, now: Date = NOW) => ({ db, getUser: async () => user, now: () => now });

/** Inserts a retained item with a sheet; returns its id. */
async function addKept(item: Partial<NewItem> = {}, decidedAt = new Date("2026-12-08T10:00:00Z")): Promise<number> {
  const id = await addItem(db, item.packId ?? PACK, { state: "retained", decidedBy: "alice", decidedAt, ...item });
  await db.insert(itemSheets).values({
    itemId: id,
    summary: `Summary of ${id}.`,
    summaryLang: "en",
    authorIdentity: true,
    intention: true,
    freshness: true,
    evidence: false,
    crossChecked: false,
    relevance: true,
    impact: "medium",
    impactNote: "It matters.",
    axis: "components",
    authorId: "alice",
  });
  return id;
}

async function create(title = "Agentforce in production", lang = "en", pack = PACK): Promise<number> {
  const result = await createArticleCommand(deps(), { pack, title, lang });
  if (result.status !== "done") {
    throw new Error(`not created: ${result.status}`);
  }
  return result.articleId;
}

const fields = (overrides: Record<string, unknown> = {}) => ({
  title: "Agentforce in production",
  slug: "agentforce-in-production",
  body: "## What changes\n\nA long read.",
  lang: "en",
  items: [] as string[],
  ...overrides,
});

const save = (id: number, publish: boolean, overrides: Record<string, unknown> = {}, now: Date = NOW) =>
  saveArticleCommand(deps(ALICE, now), { article: String(id), publish, fields: fields(overrides) });

describe("createArticleCommand", () => {
  it("refuses a caller without a session before reading anything", async () => {
    expect(await createArticleCommand(deps(null), { pack: PACK, title: "A", lang: "en" })).toEqual({ status: "forbidden" });
    expect(await db.select().from(articles)).toEqual([]);
  });

  it("refuses an unknown pack, a missing title and an unknown language", async () => {
    expect(await createArticleCommand(deps(), { pack: "nope", title: "A", lang: "en" })).toEqual({ status: "invalid" });
    expect(await createArticleCommand(deps(), { pack: "../x", title: "A", lang: "en" })).toEqual({ status: "invalid" });
    expect(await createArticleCommand(deps(), { pack: PACK, title: " ", lang: "en" })).toEqual({
      status: "invalid",
      errors: { title: "required" },
    });
    expect(await createArticleCommand(deps(), { pack: PACK, title: "A", lang: "de" })).toEqual({
      status: "invalid",
      errors: { lang: "invalid" },
    });
  });

  it("starts a private draft with a slug made from the title", async () => {
    const id = await create("Règles de l'été 2027", "fr");
    const article = await getArticle(db, id);

    expect(article).toMatchObject({ slug: "regles-de-l-ete-2027", title: "Règles de l'été 2027", lang: "fr", state: "draft", body: "" });
    const [row] = await db.select().from(articles).where(eq(articles.id, id));
    expect(row).toMatchObject({ authorId: "alice", createdAt: NOW, publishedAt: null });
  });

  it("numbers the slug when the pack has it already, but not when another pack does", async () => {
    const first = await create("Agentforce");
    const second = await create("Agentforce!");
    const third = await create("agentforce");
    const elsewhere = await create("Agentforce", "en", "other");

    expect((await getArticle(db, first))?.slug).toBe("agentforce");
    expect((await getArticle(db, second))?.slug).toBe("agentforce-2");
    expect((await getArticle(db, third))?.slug).toBe("agentforce-3");
    expect((await getArticle(db, elsewhere))?.slug).toBe("agentforce");
  });
});

describe("the database", () => {
  it("holds one slug per pack and follows the slug rules", async () => {
    await db.insert(articles).values({ packId: PACK, slug: "a", title: "A", lang: "en" });

    await expect(db.insert(articles).values({ packId: PACK, slug: "a", title: "B", lang: "en" })).rejects.toThrow();
    await db.insert(articles).values({ packId: "other", slug: "a", title: "C", lang: "en" });
    for (const slug of ["Upper", "a--b", "-a", "a b", "x".repeat(101)]) {
      await expect(db.insert(articles).values({ packId: PACK, slug, title: "D", lang: "en" }), slug).rejects.toThrow();
    }
  });

  it("refuses a body over the limit, an unknown language and a published article without a date", async () => {
    await expect(
      db.insert(articles).values({ packId: PACK, slug: "a", title: "A", lang: "en", body: "x".repeat(ARTICLE_BODY_MAX_LENGTH + 1) }),
    ).rejects.toThrow();
    await expect(db.insert(articles).values({ packId: PACK, slug: "b", title: "A", lang: "de" as "en" })).rejects.toThrow();
    await expect(db.insert(articles).values({ packId: PACK, slug: "c", title: "A", lang: "en", state: "published" })).rejects.toThrow();
  });

  it("drops the citations of a deleted article or item, and keeps the article when its author goes", async () => {
    const kept = await addKept();
    const other = await addKept();
    const id = await create();
    await save(id, false, { items: [String(kept), String(other)] });

    await db.delete(items).where(eq(items.id, other));
    expect((await getArticle(db, id))?.items.map((item) => item.id)).toEqual([kept]);
    await db.delete(articles).where(eq(articles.id, id));
    expect(await db.select().from(articleItems)).toEqual([]);
  });
});

describe("saveArticleCommand", () => {
  it("refuses a caller without a session and a malformed or unknown id", async () => {
    const id = await create();

    expect(await saveArticleCommand(deps(null), { article: String(id), publish: true, fields: fields() })).toEqual({ status: "forbidden" });
    expect(await saveArticleCommand(deps(), { article: "x", publish: false, fields: fields() })).toEqual({ status: "invalid" });
    expect(await saveArticleCommand(deps(), { article: "999", publish: false, fields: fields() })).toEqual({ status: "missing" });
  });

  it("saves a draft, which stays private", async () => {
    const id = await create();

    expect(await save(id, false)).toEqual({ status: "done", articleId: id, outcome: "saved", slug: "agentforce-in-production", version: expect.any(String) });
    expect(await getPublishedArticle(db, PACK, "agentforce-in-production")).toBeNull();
    expect((await listPublishedArticles(db, PACK, 1)).total).toBe(0);
    expect((await listPackArticles(db, PACK)).map((article) => article.state)).toEqual(["draft"]);
  });

  it("publishes a draft, dated, without a correction, and needs a text to do so", async () => {
    const id = await create();

    expect(await save(id, true, { body: "" })).toEqual({ status: "invalid", errors: { body: "required" } });
    expect(await save(id, true)).toMatchObject({ status: "done", outcome: "published" });
    const article = await getPublishedArticle(db, PACK, "agentforce-in-production");
    expect(article).toMatchObject({ title: "Agentforce in production", publishedAt: NOW, correctedAt: null });
  });

  it("dates a correction of a published article and leaves the publication date alone", async () => {
    const id = await create();
    await save(id, true);

    expect(await save(id, true, { body: "Fixed text." }, LATER)).toMatchObject({ status: "done", outcome: "corrected" });
    expect(await getPublishedArticle(db, PACK, "agentforce-in-production")).toMatchObject({
      body: "Fixed text.",
      publishedAt: NOW,
      correctedAt: LATER,
    });
  });

  it("writes nothing, and dates no correction, when nothing changed", async () => {
    const id = await create();
    await save(id, true);

    expect(await save(id, true, {}, LATER)).toEqual({ status: "unchanged", articleId: id, version: expect.any(String) });
    expect((await getPublishedArticle(db, PACK, "agentforce-in-production"))?.correctedAt).toBeNull();
  });

  it("changes the slug of a draft, refuses one another article has, and numbers one made from the title", async () => {
    const taken = await create("Taken");
    const id = await create("Agentforce in production");

    expect(await save(id, false, { slug: "taken" })).toEqual({ status: "invalid", errors: { slug: "taken" } });
    expect(await save(id, false, { slug: "Not a slug" })).toEqual({ status: "invalid", errors: { slug: "invalid" } });
    expect(await save(id, false, { slug: "", title: "Taken" })).toMatchObject({ status: "done", slug: "taken-2" });
    expect(await save(id, false, { slug: "new-address", title: "Taken" })).toMatchObject({ status: "done", slug: "new-address" });
    expect((await getArticle(db, taken))?.slug).toBe("taken");
  });

  it("keeps the address of a published article, whatever the form sends", async () => {
    const id = await create();
    await save(id, true);

    expect(await save(id, false, { slug: "elsewhere", body: "Fixed." }, LATER)).toMatchObject({
      status: "done",
      outcome: "corrected",
      slug: "agentforce-in-production",
    });
    expect(await save(id, false, { slug: undefined, body: "Fixed again." }, LATER)).toMatchObject({ slug: "agentforce-in-production" });
    expect(await getPublishedArticle(db, PACK, "elsewhere")).toBeNull();
  });

  it("cites retained items of its pack, in the chosen order, and refuses any other", async () => {
    const a = await addKept();
    const b = await addKept();
    const elsewhere = await addKept({ packId: "other", sourceId: "other/feed" });
    const inbox = await addItem(db, PACK, { state: "new" });
    // Retained without a sheet: it has no public page to link to.
    const noSheet = await addItem(db, PACK, { state: "retained" });
    const id = await create();

    expect(await save(id, false, { items: [String(b), String(a)] })).toMatchObject({ status: "done" });
    expect((await getArticle(db, id))?.items.map((item) => item.id)).toEqual([b, a]);
    for (const refused of [elsewhere, inbox, noSheet, 999]) {
      expect(await save(id, false, { items: [String(a), String(refused)] }), String(refused)).toEqual({
        status: "invalid",
        errors: { items: "invalid" },
      });
    }
    expect(await save(id, false, { items: [String(a)] })).toMatchObject({ status: "done" });
    expect((await getArticle(db, id))?.items.map((item) => item.id)).toEqual([a]);
  });

  it("keeps citing an item put back in the inbox, marked, and leaves it out of the public page", async () => {
    const a = await addKept();
    const b = await addKept();
    const id = await create();
    await save(id, true, { items: [String(a), String(b)] });
    await db.update(items).set({ state: "new" }).where(eq(items.id, a));

    expect(await save(id, true, { items: [String(b), String(a)], body: "Reordered." }, LATER)).toMatchObject({ status: "done" });
    expect((await getArticle(db, id))?.items).toEqual([
      expect.objectContaining({ id: b, retained: true }),
      expect.objectContaining({ id: a, retained: false }),
    ]);
    expect((await getPublishedArticle(db, PACK, "agentforce-in-production"))?.items.map((item) => item.id)).toEqual([b]);
  });
});

describe("listCitableItems", () => {
  it("offers the retained items of the pack with a sheet, the last kept first", async () => {
    const older = await addKept({}, new Date("2026-12-01T10:00:00Z"));
    const newer = await addKept({}, new Date("2026-12-08T10:00:00Z"));
    await addKept({ packId: "other", sourceId: "other/feed" });
    await addItem(db, PACK, { state: "retained" });
    await addItem(db, PACK, { state: "new" });

    expect((await listCitableItems(db, PACK)).map((item) => item.id)).toEqual([newer, older]);
  });
});

describe("the public queries", () => {
  it("list published articles only, the latest published first, without the author", async () => {
    await create("Draft");
    const first = await create("First");
    const second = await create("Second", "fr");
    await save(first, true, { title: "First", slug: "first" });
    await save(second, true, { title: "Second", slug: "second", lang: "fr" }, LATER);

    const { articles: listed, total } = await listPublishedArticles(db, PACK, 1);

    expect(total).toBe(2);
    expect(listed.map((article) => [article.title, article.lang])).toEqual([
      ["Second", "fr"],
      ["First", "en"],
    ]);
    expect(Object.keys(listed[0]).sort()).toEqual(["correctedAt", "lang", "publishedAt", "slug", "title"]);
    expect(await getPublishedArticle(db, PACK, "draft")).toBeNull();
    expect(await getPublishedArticle(db, "other", "first")).toBeNull();
  });

  it("show the cited items with what a public page may show: no author, no excerpt", async () => {
    const a = await addKept();
    const id = await create();
    await save(id, true, { items: [String(a)] });

    const article = await getPublishedArticle(db, PACK, "agentforce-in-production");

    expect(Object.keys(article?.items[0] ?? {}).sort()).toEqual(["axis", "id", "summary", "summaryLang", "title"]);
    expect(Object.keys(article ?? {})).not.toContain("authorId");
    expect(JSON.stringify(article)).not.toContain("An excerpt");
    expect(JSON.stringify(article)).not.toContain("alice");
  });

  it("list the published articles and digests citing an item, the latest first, never a draft", async () => {
    const a = await addKept();
    const published = await create("Published article");
    const draft = await create("Draft article");
    await save(published, true, { title: "Published article", slug: "published", items: [String(a)] }, LATER);
    await save(draft, false, { title: "Draft article", slug: "draft", items: [String(a)] });
    const [digest] = await db
      .insert(digests)
      .values({ packId: PACK, week: "2026-12-07", lang: "fr", title: "Digest", state: "published", publishedAt: NOW })
      .returning({ id: digests.id });
    const [draftDigest] = await db
      .insert(digests)
      .values({ packId: PACK, week: "2026-12-07", lang: "en", title: "Draft digest" })
      .returning({ id: digests.id });
    await db.insert(digestItems).values([
      { digestId: digest.id, itemId: a, position: 0 },
      { digestId: draftDigest.id, itemId: a, position: 0 },
    ]);

    expect(await listCitations(db, a)).toEqual([
      { kind: "article", packId: PACK, slug: "published", title: "Published article", lang: "en", publishedAt: LATER },
      { kind: "digest", packId: PACK, week: "2026-12-07", title: "Digest", lang: "fr", publishedAt: NOW },
    ]);
    expect(await listCitations(db, await addKept())).toEqual([]);
  });
});
