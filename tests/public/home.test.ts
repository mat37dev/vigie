import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LatestItemRow } from "@/components/latest-item-row";
import type { Db } from "@/db/client";
import { eq } from "drizzle-orm";
import { user } from "@/db/auth-schema";
import { itemSheets, type ItemState, type NewItemSheet, packs as packsTable, sources } from "@/db/schema";
import { getHomeCards, HOME_FEED_ITEMS } from "@/public/home";
import { publicMetadata } from "@/public/metadata";
import { publicHomePath } from "@/public/params";
import { LATEST_ITEMS, listLatestPublicItems, listPublicPacks } from "@/public/queries";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack, addUser } from "../helpers/inbox";

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date(Date.UTC(2026, 11, 8, 12, 0, 0));
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY);
/** A feed excerpt no public result may carry. */
const EXCERPT = "PRIVATE-EXCERPT-4b2d: the feed's own words";

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  await addPack(db, "salesforce");
  await addPack(db, "design-web");
  await addPack(db, "empty");
  await addUser(db, "alice");
  await db.update(user).set({ name: "Alice Martin" }).where(eq(user.id, "alice"));
});

afterEach(async () => {
  await closeTestDb(db);
});

const SHEET: Omit<NewItemSheet, "itemId"> = {
  summary: "What changed.",
  summaryLang: "en",
  authorIdentity: true,
  intention: true,
  freshness: false,
  evidence: true,
  crossChecked: false,
  relevance: true,
  impact: "medium",
  impactNote: "It matters.",
  axis: "components",
  tags: [],
  links: [],
  authorId: "alice",
};

/** Inserts an item of `pack` in `state` (retained unless said otherwise), with a sheet unless told not to. */
async function addKept(
  pack: string,
  options: { state?: ItemState; decidedAt?: Date | null; sheet?: boolean; title?: string } = {},
): Promise<number> {
  const id = await addItem(db, pack, {
    state: options.state ?? "retained",
    decidedBy: "alice",
    decidedAt: options.decidedAt === undefined ? daysAgo(1) : options.decidedAt,
    excerpt: EXCERPT,
    ...(options.title ? { title: options.title } : {}),
  });
  if (options.sheet !== false) {
    await db.insert(itemSheets).values({ itemId: id, ...SHEET });
  }
  return id;
}

describe("listPublicPacks", () => {
  it("counts the retained items with a sheet of each pack, and lists a pack with none at 0", async () => {
    await addKept("salesforce");
    await addKept("salesforce");
    await addKept("design-web");
    // Not public: sorted out, still in the inbox, filtered, or kept without a sheet.
    await addKept("salesforce", { state: "discarded" });
    await addKept("salesforce", { state: "new", decidedAt: null });
    await addKept("design-web", { state: "filtered", decidedAt: null, sheet: false });
    await addKept("design-web", { sheet: false });

    const packs = await listPublicPacks(db);

    expect(packs.map((pack) => [pack.id, pack.retained])).toEqual([
      ["design-web", 1],
      ["empty", 0],
      ["salesforce", 2],
    ]);
    expect(packs[0].config.name).toEqual({ fr: "design-web", en: "design-web" });
  });

  it("leaves out an archived pack", async () => {
    await db.update(packsTable).set({ archivedAt: daysAgo(1) }).where(eq(packsTable.id, "empty"));

    expect((await listPublicPacks(db)).map((pack) => pack.id)).toEqual(["design-web", "salesforce"]);
  });
});

describe("listLatestPublicItems", () => {
  it("lists the retained items of every pack together, the latest decision first", async () => {
    const old = await addKept("salesforce", { decidedAt: daysAgo(9) });
    const recent = await addKept("design-web", { decidedAt: daysAgo(1) });
    const middle = await addKept("salesforce", { decidedAt: daysAgo(4) });
    const undated = await addKept("design-web", { decidedAt: null });
    await addKept("salesforce", { state: "discarded", decidedAt: daysAgo(0) });
    await addKept("salesforce", { state: "new", decidedAt: null });
    await addKept("design-web", { decidedAt: daysAgo(0), sheet: false });

    const latest = await listLatestPublicItems(db);

    expect(latest.map((item) => item.id)).toEqual([recent, middle, old, undated]);
    expect(latest.map((item) => item.pack.id)).toEqual(["design-web", "salesforce", "salesforce", "design-web"]);
  });

  it("keeps six by default", async () => {
    for (let day = 0; day < 8; day += 1) {
      await addKept(day % 2 ? "salesforce" : "design-web", { decidedAt: daysAgo(day) });
    }

    expect(LATEST_ITEMS).toBe(6);
    expect(await listLatestPublicItems(db)).toHaveLength(6);
    expect(await listLatestPublicItems(db, 3)).toHaveLength(3);
  });

  it("gives the public part of the sheet with the score, and never the excerpt or the members", async () => {
    const id = await addKept("salesforce", { title: "A kept post", decidedAt: daysAgo(2) });

    const [item] = await listLatestPublicItems(db);

    expect(item).toEqual({
      id,
      title: "A kept post",
      pack: { id: "salesforce", config: expect.objectContaining({ id: "salesforce" }), archivedAt: null },
      decidedAt: daysAgo(2),
      summary: "What changed.",
      summaryLang: "en",
      score: 4,
      keptBy: "Alice",
    });
    const text = JSON.stringify(item);
    expect(text).not.toContain(EXCERPT);
    expect(text).not.toContain("alice");
  });

  it("is empty while nothing is kept", async () => {
    await addKept("salesforce", { state: "new", decidedAt: null, sheet: false });

    expect(await listLatestPublicItems(db)).toEqual([]);
  });
});

describe("getHomeCards", () => {
  it("gives each pack its latest kept item and the first items of its official feed", async () => {
    // The kept items come from the pack's press source; the feed is that of its official one.
    await db.insert(sources).values({
      id: "salesforce/official",
      key: "official",
      packId: "salesforce",
      name: "Official blog",
      url: "https://official.example.com/feed.xml",
      type: "rss",
      lang: "en",
      category: "official",
      showcase: true,
      method: "pull",
      owner: "octocat",
      filter: "all",
    });
    const older = await addKept("salesforce", { decidedAt: daysAgo(3), title: "Older kept" });
    const latest = await addKept("salesforce", { decidedAt: daysAgo(1), title: "Latest kept" });
    // Kept later, in another pack: it does not take the salesforce card.
    await addKept("design-web", { decidedAt: daysAgo(0), title: "Design kept" });
    const feed = [];
    for (let day = 1; day <= HOME_FEED_ITEMS + 1; day++) {
      feed.push(await addItem(db, "salesforce", { sourceKey: "official", state: "new", publishedAt: daysAgo(day), excerpt: EXCERPT }));
    }

    const cards = await getHomeCards(db);
    const salesforce = cards.find((card) => card.pack.id === "salesforce");

    expect(cards.map((card) => card.pack.id)).toEqual(["design-web", "empty", "salesforce"]);
    expect(salesforce?.featured?.id).toBe(latest);
    expect(salesforce?.featured?.id).not.toBe(older);
    expect(salesforce?.feed.map((item) => item.id)).toEqual(feed.slice(0, HOME_FEED_ITEMS));
  });

  it("gives a pack with nothing kept and no feed an empty card", async () => {
    const cards = await getHomeCards(db);

    expect(cards.find((card) => card.pack.id === "empty")).toMatchObject({ featured: null, feed: [] });
  });
});

describe("LatestItemRow", () => {
  const props = {
    title: "A kept post",
    href: "/en/items/7",
    pack: { name: "Salesforce", href: "/en/packs/salesforce" },
    keptLabel: "Kept on Dec 7, 2026",
    scoreLabel: "Score 4 / 6",
    summary: "What changed.",
    summaryLang: "fr",
    langBadge: { code: "FR", label: "Summary in French" },
  };

  it("links the title to the item page and the pack to its page, with the date, the score and the summary", () => {
    const html = renderToStaticMarkup(createElement(LatestItemRow, props));

    expect(html).toContain('href="/en/items/7"');
    expect(html).toContain('href="/en/packs/salesforce"');
    expect(html).toContain("Kept on Dec 7, 2026");
    expect(html).toContain("Score 4 / 6");
    expect(html).toMatch(/lang="fr"[^>]*>What changed\.</);
    expect(html).toContain("line-clamp-2");
    expect(html).toContain("Summary in French");
  });

  it("shows no badge for a summary in the page's language, and renders values as text only", () => {
    const html = renderToStaticMarkup(
      createElement(LatestItemRow, { ...props, langBadge: undefined, title: "<script>alert(1)</script>" }),
    );

    expect(html).not.toContain("data-lang-badge");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });
});

describe("home metadata", () => {
  it("points at the home page of each locale", () => {
    const metadata = publicMetadata({
      locale: "fr",
      pathFor: publicHomePath,
      title: "Vigie · une veille technologique open source",
      description: "Un moteur de veille.",
      type: "website",
      origin: "https://vigie.example.org",
    });

    expect(metadata.alternates).toEqual({
      canonical: "https://vigie.example.org/fr",
      languages: { fr: "https://vigie.example.org/fr", en: "https://vigie.example.org/en" },
    });
    expect(metadata.openGraph).toMatchObject({ url: "https://vigie.example.org/fr", locale: "fr_FR", type: "website" });
  });
});
