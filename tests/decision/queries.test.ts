import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { articleItems, articles, itemSheets, type Impact, type NewItemSheet } from "@/db/schema";
import { listEvidenceIssues, renderEvidenceIssues, resolveEvidence } from "@/decision/queries";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack } from "../helpers/inbox";

const PUBLISHED = new Date("2027-03-01T10:00:00Z");

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  await addPack(db, "garden");
  await addPack(db, "design");
});

afterEach(async () => {
  await closeTestDb(db);
});

const SHEET: Omit<NewItemSheet, "itemId"> = {
  summary: "What changed.",
  summaryLang: "en",
  authorIdentity: true,
  intention: true,
  freshness: true,
  evidence: true,
  crossChecked: false,
  relevance: true,
  impact: "medium",
  impactNote: "It matters.",
  axis: "components",
  tags: [],
  links: [],
};

async function addKept(pack: string, impact: Impact = "medium", title = "Kept"): Promise<number> {
  const id = await addItem(db, pack, { state: "retained", title, excerpt: "SECRET EXCERPT", publishedAt: PUBLISHED });
  await db.insert(itemSheets).values({ itemId: id, ...SHEET, impact });
  return id;
}

async function addArticle(pack: string, slug: string, state: "draft" | "published", itemIds: number[] = []): Promise<void> {
  const [row] = await db
    .insert(articles)
    .values({
      packId: pack,
      slug,
      title: `Article ${slug}`,
      body: "## Start\n\nThe **clay** soil.",
      lang: "en",
      state,
      publishedAt: state === "published" ? PUBLISHED : null,
    })
    .returning({ id: articles.id });
  if (itemIds.length > 0) {
    await db.insert(articleItems).values(itemIds.map((itemId, position) => ({ articleId: row.id, itemId, position })));
  }
}

describe("resolveEvidence", () => {
  it("gives the kept items and published articles in the order of the file, without any excerpt", async () => {
    const a = await addKept("garden", "low", "First");
    const b = await addKept("garden", "high", "Second");
    await addArticle("garden", "clay", "published", [a, b]);

    const { shown, issues } = await resolveEvidence(db, "garden", [`/fr/items/${b}`, "/fr/packs/garden/articles/clay", `/en/items/${a}`]);

    expect(issues).toEqual([]);
    expect(shown.map((entry) => entry.title)).toEqual(["Second", "Article clay", "First"]);
    expect(shown[0]).toEqual({
      kind: "item",
      id: b,
      title: "Second",
      sourceName: "Source feed",
      date: PUBLISHED,
      summary: "What changed.",
      summaryLang: "en",
      impact: "high",
      impactNote: "It matters.",
    });
    expect(JSON.stringify(shown)).not.toContain("SECRET");
  });

  it("gives an article the highest impact among the items it cites that are still kept", async () => {
    const low = await addKept("garden", "low");
    const gone = await addItem(db, "garden", { state: "discarded" });
    await db.insert(itemSheets).values({ itemId: gone, ...SHEET, impact: "high" });
    await addArticle("garden", "clay", "published", [low, gone]);
    await addArticle("garden", "alone", "published");

    const { shown } = await resolveEvidence(db, "garden", ["/fr/packs/garden/articles/clay", "/fr/packs/garden/articles/alone"]);

    expect(shown[0]).toMatchObject({ kind: "article", slug: "clay", impact: "low", citedCount: 1 });
    expect(shown[1]).toMatchObject({ kind: "article", slug: "alone", impact: null, citedCount: 0 });
  });

  it("hides what is not public and says why, in the order of the file", async () => {
    const kept = await addKept("garden");
    const back = await addItem(db, "garden", { state: "new" });
    await db.insert(itemSheets).values({ itemId: back, ...SHEET });
    const bare = await addItem(db, "garden", { state: "retained" });
    const other = await addKept("design");
    await addArticle("garden", "draft", "draft");
    const links = [
      "/fr/items/999999",
      `/fr/items/${back}`,
      `/fr/items/${bare}`,
      `/fr/items/${kept}`,
      `/fr/items/${other}`,
      "/fr/packs/garden/articles/draft",
      "/fr/packs/garden/articles/none",
      "/fr/packs/design/articles/none",
      "not an address",
    ];

    const { shown, issues } = await resolveEvidence(db, "garden", links);

    expect(shown.map((entry) => entry.kind === "item" && entry.id)).toEqual([kept]);
    expect(issues).toEqual([
      { link: links[0], reason: "missing" },
      { link: links[1], reason: "notKept" },
      { link: links[2], reason: "notKept" },
      { link: links[4], reason: "otherPack" },
      { link: links[5], reason: "notPublished" },
      { link: links[6], reason: "missing" },
      { link: links[7], reason: "otherPack" },
      { link: links[8], reason: "missing" },
    ]);
  });

  it("has nothing to show or report without evidence", async () => {
    expect(await resolveEvidence(db, "garden", [])).toEqual({ shown: [], issues: [] });
  });
});

describe("listEvidenceIssues", () => {
  const decision = (evidence: string[]) => ({
    status: "draft" as const,
    date: "2027-03-30",
    text: { fr: "a", en: "a" },
    evidence,
  });

  it("lists only the packs whose decision cites something that is not public", async () => {
    const kept = await addKept("garden");

    const issues = await listEvidenceIssues(db, [
      { id: "garden", config: { decision: decision([`/fr/items/${kept}`]) } },
      { id: "design", config: { decision: decision(["/fr/items/999999"]) } },
      { id: "none", config: {} },
    ]);

    expect(issues).toEqual([{ packId: "design", issues: [{ link: "/fr/items/999999", reason: "missing" }] }]);
    expect(renderEvidenceIssues(issues)).toBe(
      "design: the decision page hides 1 of the evidence of pack.yml\n  /fr/items/999999: does not exist",
    );
  });

  it("prints nothing when everything is public", async () => {
    expect(renderEvidenceIssues(await listEvidenceIssues(db, []))).toBe("");
  });
});
