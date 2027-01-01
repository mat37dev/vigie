import { eq } from "drizzle-orm";
import { parseRssFeed } from "feedsmith";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { articles, digests, items, itemSheets, packs, type NewItem } from "@/db/schema";
import { FEED_SIZE, listFeedItems, listSiteFeedItems, packFeedResponse, siteFeedResponse } from "@/public/feed";
import { publicMetadata } from "@/public/metadata";
import { publicFeedPath, publicSiteFeedPath } from "@/public/params";
import { getPublicPack, listPublicPacks } from "@/public/queries";
import { buildRss, rssDate, xmlText } from "@/public/rss";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack, addUser } from "../helpers/inbox";

const ORIGIN = "https://vigie.example.org";
const texts = async (_pack?: unknown, axis?: { id: string }) => ({
  title: axis ? `salesforce, ${axis.id} · Vigie` : "salesforce · Vigie",
  digest: "Digest",
  article: "Article",
});

/**
 * Checks that a document is well-formed XML: one root, every tag closed in order, attributes quoted, and no raw
 * `<` or `&` that does not start markup or a known entity. Enough to catch a value written without escaping.
 */
function assertWellFormed(xml: string): void {
  const body = xml.replace(/^<\?xml [^?]*\?>\s*/, "");
  const stack: string[] = [];
  let roots = 0;
  const token = /<(\/?)([A-Za-z][\w:.-]*)((?:\s+[\w:.-]+="[^"<&]*(?:&(?:amp|lt|gt|quot|apos);[^"<&]*)*")*)\s*(\/?)>|([^<]+)/gy;
  let match: RegExpExecArray | null;
  let consumed = 0;
  while ((match = token.exec(body)) !== null) {
    consumed = token.lastIndex;
    const [, closing, name, , selfClosing, text] = match;
    if (text !== undefined) {
      expect(text.replace(/&(?:amp|lt|gt|quot|apos);/g, ""), "raw & or > in text").not.toMatch(/[&]/);
      continue;
    }
    if (closing) {
      expect(stack.pop(), `closing ${name}`).toBe(name);
    } else if (!selfClosing) {
      if (stack.length === 0) roots += 1;
      stack.push(name);
    } else if (stack.length === 0) {
      roots += 1;
    }
  }
  expect(consumed, "unparsed markup").toBe(body.length);
  expect(stack).toEqual([]);
  expect(roots).toBe(1);
}

describe("xmlText", () => {
  it("escapes the markup characters and quotes", () => {
    expect(xmlText(`a & b < c > d "e" 'f'`)).toBe("a &amp; b &lt; c &gt; d &quot;e&quot; &apos;f&apos;");
  });

  it("drops the characters XML 1.0 forbids, and keeps tabs, line breaks and emoji", () => {
    expect(xmlText("a\u0000b\u0007c\u001Fd￾e\uD800f\tg\nh 🚀")).toBe("abcdef\tg\nh 🚀");
  });
});

describe("buildRss", () => {
  it("writes a well-formed RSS 2.0 document that a feed parser reads back as it was", () => {
    const xml = buildRss({
      title: `Sales & "force" <beta>`,
      link: "https://vigie.example.org/fr/packs/salesforce",
      description: "Ce que l'équipe garde\u0001.",
      language: "fr",
      self: "https://vigie.example.org/fr/packs/salesforce/feed.xml?a=1&b=2",
      items: [
        {
          title: "R&D <script>alert(1)</script>",
          link: "https://vigie.example.org/fr/items/1",
          date: new Date("2026-12-09T09:00:00Z"),
          description: 'Résumé "cité" & <b>gras</b>\u000B.',
          categories: ["IA & agents"],
        },
      ],
    });

    assertWellFormed(xml);
    expect(xml).not.toContain("<script");
    expect(xml).toContain('<atom:link href="https://vigie.example.org/fr/packs/salesforce/feed.xml?a=1&amp;b=2" rel="self" type="application/rss+xml"/>');
    expect(xml).toContain('<guid isPermaLink="true">https://vigie.example.org/fr/items/1</guid>');
    expect(xml).toContain("<pubDate>Wed, 09 Dec 2026 09:00:00 GMT</pubDate>");
    const feed = parseRssFeed(xml);
    expect(feed.title).toBe(`Sales & "force" <beta>`);
    expect(feed.language).toBe("fr");
    expect(feed.items?.[0]?.title).toBe("R&D <script>alert(1)</script>");
    expect(feed.items?.[0]?.description).toBe('Résumé "cité" & <b>gras</b>.');
  });

  it("dates the channel with its newest entry, and leaves the date out of an empty feed", () => {
    const channel = { title: "T", link: "https://a.example", description: "D", language: "en", self: "https://a.example/feed.xml" };
    expect(buildRss({ ...channel, items: [] })).not.toContain("lastBuildDate");
    assertWellFormed(buildRss({ ...channel, items: [] }));
    expect(rssDate(new Date("2027-01-01T00:00:00Z"))).toBe("Fri, 01 Jan 2027 00:00:00 GMT");
  });
});

describe("the feeds", () => {
  const PACK = "salesforce";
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

  async function addKept(decidedAt: Date, item: Partial<NewItem> = {}, summary = "A summary.", axis = "components"): Promise<number> {
    const id = await addItem(db, item.packId ?? PACK, { state: "retained", decidedAt, excerpt: "SECRET EXCERPT", ...item });
    await db.insert(itemSheets).values({
      itemId: id,
      summary,
      summaryLang: "en",
      authorIdentity: true,
      intention: true,
      freshness: true,
      evidence: true,
      crossChecked: true,
      relevance: true,
      impact: "high",
      impactNote: "Why.",
      axis,
      authorId: "alice",
    });
    return id;
  }

  /** The axes that `listItems` was asked for: nothing is read, or cached, for the others. */
  let asked: Array<string | undefined> = [];

  const respond = (id = PACK, locale = "fr", search = "") => {
    asked = [];
    return packFeedResponse({
      loadPack: (packId) => getPublicPack(db, packId),
      listItems: (pack, words, axis) => {
        asked.push(axis);
        return listFeedItems(db, pack, { locale, origin: ORIGIN, texts: words, axis });
      },
      locale,
      id,
      query: new URLSearchParams(search),
      origin: ORIGIN,
      texts,
    });
  };

  const respondSite = (locale = "fr", search = "") =>
    siteFeedResponse({
      listItems: async (words) =>
        listSiteFeedItems(db, await listPublicPacks(db), { locale, origin: ORIGIN, texts: words }),
      locale,
      query: new URLSearchParams(search),
      origin: ORIGIN,
      texts: { title: "Vigie", description: "Every pack", digest: "Digest", article: "Article" },
    });

  /** A second axis for the pack, next to the one the helper gives it. */
  async function addAxis(id: string): Promise<void> {
    const pack = await getPublicPack(db, PACK);
    if (!pack) throw new Error("no pack");
    const axis = { ...pack.config.axes[0], id, name: { fr: "Marché & carrières", en: "Market & careers" } };
    await db.update(packs).set({ config: { ...pack.config, axes: [...pack.config.axes, axis] } }).where(eq(packs.id, PACK));
  }

  const entriesOf = async (response: Response) => parseRssFeed(await response.text()).items ?? [];

  it("answers a real 404 for an unknown or malformed pack", async () => {
    expect((await respond("nope")).status).toBe(404);
    expect((await respond("../etc")).status).toBe(404);
  });

  it("is served as RSS, cached a short while, with the channel of the pack in the locale", async () => {
    const response = await respond(PACK, "en");
    const xml = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/rss+xml; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("public, max-age=900");
    assertWellFormed(xml);
    const feed = parseRssFeed(xml);
    expect(feed).toMatchObject({ title: "salesforce · Vigie", link: `${ORIGIN}/en/packs/salesforce`, description: "A pack", language: "en" });
    expect(xml).toContain(`<atom:link href="${ORIGIN}/en/packs/salesforce/feed.xml" rel="self"`);
  });

  it("lists retained items, published digests and published articles, newest first, with summaries and never excerpts", async () => {
    const item = await addKept(new Date("2026-12-08T10:00:00Z"), { title: `Q&A <live> "now"` }, "Summary & <more>\u0002.");
    await addKept(new Date("2026-12-01T10:00:00Z"), { packId: "other", sourceId: "other/feed" });
    await addItem(db, PACK, { state: "new", title: "Not kept" });
    await addItem(db, PACK, { state: "discarded", title: "Discarded" });
    await db.insert(digests).values([
      { packId: PACK, week: "2026-12-07", lang: "fr", title: "Synthèse", body: "## Titre\n\n**Gras** et [lien](https://x.example).", state: "published", publishedAt: new Date("2026-12-09T08:00:00Z") },
      { packId: PACK, week: "2026-12-07", lang: "en", title: "Draft digest", body: "Hidden" },
    ]);
    await db.insert(articles).values([
      { packId: PACK, slug: "deep-dive", title: "Deep dive", body: "Long *read*.", lang: "en", state: "published", publishedAt: new Date("2026-12-10T08:00:00Z") },
      { packId: PACK, slug: "draft", title: "Draft article", body: "Hidden", lang: "en" },
    ]);

    const xml = await (await respond()).text();
    assertWellFormed(xml);
    const feed = parseRssFeed(xml);

    expect(feed.items?.map((entry) => entry.title)).toEqual(["Deep dive", "Synthèse", `Q&A <live> "now"`]);
    expect(feed.items?.map((entry) => entry.link)).toEqual([
      `${ORIGIN}/fr/packs/salesforce/articles/deep-dive`,
      `${ORIGIN}/fr/packs/salesforce/digests/2026-12-07-fr`,
      `${ORIGIN}/fr/items/${item}`,
    ]);
    expect(feed.items?.map((entry) => entry.description)).toEqual(["Long read.", "Titre Gras et lien.", "Summary & <more>."]);
    expect(feed.items?.map((entry) => entry.categories?.map((category) => category.name))).toEqual([["Article"], ["Digest"], ["Composants"]]);
    expect(feed.items?.[2]?.pubDate).toBe("Tue, 08 Dec 2026 10:00:00 GMT");
    expect(xml).not.toContain("SECRET EXCERPT");
    expect(xml).not.toMatch(/Hidden|Draft|Not kept|Discarded/);
  });

  it("keeps the newest entries only", async () => {
    const start = Date.UTC(2026, 10, 1);
    for (let i = 0; i < FEED_SIZE + 5; i += 1) {
      await addKept(new Date(start + i * 3_600_000), { title: `Item ${i}` });
    }
    await db.insert(articles).values({
      packId: PACK,
      slug: "old",
      title: "Old article",
      body: "Text.",
      lang: "en",
      state: "published",
      publishedAt: new Date(start - 86_400_000),
    });

    const feed = parseRssFeed(await (await respond()).text());

    expect(feed.items).toHaveLength(FEED_SIZE);
    expect(feed.items?.[0]?.title).toBe(`Item ${FEED_SIZE + 4}`);
    expect(feed.items?.at(-1)?.title).toBe("Item 5");
    expect(feed.items?.map((entry) => entry.title)).not.toContain("Old article");
  });

  it("follows an item that leaves the retained list", async () => {
    const id = await addKept(new Date("2026-12-08T10:00:00Z"), { title: "Kept then returned" });
    await db.update(items).set({ state: "new" }).where(eq(items.id, id));

    expect(await (await respond()).text()).not.toContain("Kept then returned");
  });

  describe("of an axis", () => {
    it("holds the kept items of this axis alone: a digest or an article has no axis", async () => {
      await addAxis("market");
      const market = await addKept(new Date("2026-12-08T10:00:00Z"), { title: "On the market" }, "S & co.", "market");
      await addKept(new Date("2026-12-09T10:00:00Z"), { title: "On components" });
      await db.insert(digests).values({ packId: PACK, week: "2026-12-07", lang: "fr", title: "Synthèse", body: "B", state: "published", publishedAt: new Date() });
      await db.insert(articles).values({ packId: PACK, slug: "a", title: "Article", body: "B", lang: "en", state: "published", publishedAt: new Date() });

      const response = await respond(PACK, "fr", "axis=market");
      const xml = await response.text();

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/rss+xml; charset=utf-8");
      expect(response.headers.get("cache-control")).toBe("public, max-age=900");
      assertWellFormed(xml);
      const feed = parseRssFeed(xml);
      expect(feed.title).toBe("salesforce, market · Vigie");
      expect(feed.link).toBe(`${ORIGIN}/fr/packs/salesforce/selection?axis=market`);
      expect(xml).toContain(`<atom:link href="${ORIGIN}/fr/packs/salesforce/feed.xml?axis=market" rel="self"`);
      expect(feed.items?.map((entry) => entry.title)).toEqual(["On the market"]);
      expect(feed.items?.[0]?.guid?.value).toBe(`${ORIGIN}/fr/items/${market}`);
      expect(feed.items?.[0]?.categories?.map((category) => category.name)).toEqual(["Marché & carrières"]);
      expect(xml).not.toContain("SECRET EXCERPT");
    });

    it("goes back as far as the pack's own feed, whatever the other axes received since", async () => {
      await addAxis("market");
      const start = Date.UTC(2026, 10, 1);
      await addKept(new Date(start), { title: "Old, on the market" }, "S.", "market");
      for (let i = 1; i <= FEED_SIZE; i += 1) await addKept(new Date(start + i * 3_600_000));

      expect((await entriesOf(await respond())).map((entry) => entry.title)).not.toContain("Old, on the market");
      expect((await entriesOf(await respond(PACK, "fr", "axis=market"))).map((entry) => entry.title)).toEqual(["Old, on the market"]);
    });

    it("is an empty feed for an axis of the pack with nothing kept yet", async () => {
      await addAxis("market");
      const response = await respond(PACK, "fr", "axis=market");

      expect(response.status).toBe(200);
      expect(await entriesOf(response)).toEqual([]);
    });

    it.each(["axis=nope", "axis=", "axis", "axis=components&axis=components", "axis=components&axis=nope", "axis=Components", "axis=components%20", "axis=__proto__"])(
      "is not found, and nothing is read, for ?%s",
      async (search) => {
        await addKept(new Date("2026-12-08T10:00:00Z"));
        const response = await respond(PACK, "fr", search);

        expect(response.status).toBe(404);
        expect(await response.text()).toBe("Not found");
        expect(asked).toEqual([]);
      },
    );

    it("leaves the other parameters of an address alone, such as those a shared link gains", async () => {
      await addKept(new Date("2026-12-08T10:00:00Z"), { title: "Kept" });
      const xml = await (await respond(PACK, "fr", "utm_source=x")).text();

      expect(asked).toEqual([undefined]);
      expect(xml).toContain(`<atom:link href="${ORIGIN}/fr/packs/salesforce/feed.xml" rel="self"`);
      expect(parseRssFeed(xml).items).toHaveLength(1);
    });
  });

  describe("of the site", () => {
    it("gathers the packs still followed, newest first, each entry under the same id as in the feed of its pack", async () => {
      await addPack(db, "gone");
      await db.update(packs).set({ archivedAt: new Date() }).where(eq(packs.id, "gone"));
      const first = await addKept(new Date("2026-12-08T10:00:00Z"), { title: "From salesforce" });
      const second = await addKept(new Date("2026-12-09T10:00:00Z"), { title: "From other", packId: "other", sourceId: "other/feed" });
      await addKept(new Date("2026-12-10T10:00:00Z"), { title: "Archived item", packId: "gone", sourceId: "gone/feed" });
      await addItem(db, PACK, { state: "new", title: "Not kept" });
      const published = { body: "Text.", lang: "en", state: "published", publishedAt: new Date("2026-12-11T10:00:00Z") } as const;
      const draft = { body: "Hidden", lang: "en" } as const;
      await db.insert(digests).values([
        { ...published, packId: "other", week: "2026-12-07", title: "Digest of other" },
        { ...published, packId: "gone", week: "2026-12-07", title: "Archived digest" },
        { ...draft, packId: PACK, week: "2026-12-07", title: "Draft digest" },
      ]);
      await db.insert(articles).values([
        { ...published, packId: PACK, slug: "deep", title: "Article of salesforce", publishedAt: new Date("2026-12-12T10:00:00Z") },
        { ...published, packId: "gone", slug: "deep", title: "Archived article" },
        { ...draft, packId: "other", slug: "draft", title: "Draft article" },
      ]);

      const response = await respondSite();
      const xml = await response.text();

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/rss+xml; charset=utf-8");
      expect(response.headers.get("cache-control")).toBe("public, max-age=900");
      assertWellFormed(xml);
      const feed = parseRssFeed(xml);
      expect(feed).toMatchObject({ title: "Vigie", link: `${ORIGIN}/fr`, description: "Every pack", language: "fr" });
      expect(xml).toContain(`<atom:link href="${ORIGIN}/fr/feed.xml" rel="self"`);
      expect(feed.items?.map((entry) => entry.title)).toEqual(["Article of salesforce", "Digest of other", "From other", "From salesforce"]);
      expect(feed.items?.map((entry) => entry.categories?.map((category) => category.name))).toEqual([
        ["salesforce", "Article"],
        ["other", "Digest"],
        ["other", "Composants"],
        ["salesforce", "Composants"],
      ]);
      const ids = (entries: typeof feed.items) => entries?.map((entry) => entry.guid?.value);
      expect(ids(feed.items)?.slice(2)).toEqual([`${ORIGIN}/fr/items/${second}`, `${ORIGIN}/fr/items/${first}`]);
      const ofPacks = [...(await entriesOf(await respond())), ...(await entriesOf(await respond("other")))];
      expect(ids(feed.items)?.toSorted()).toEqual(ids(ofPacks)?.toSorted());
      expect(xml).not.toMatch(/SECRET EXCERPT|Hidden|Draft|Archived|Not kept/);
    });

    it("keeps the newest entries only, and is empty for a site without packs", async () => {
      for (let i = 0; i < FEED_SIZE; i += 1) {
        const packId = i % 2 ? "other" : PACK;
        await addKept(new Date(Date.UTC(2026, 10, 1, i)), { title: `Item ${i}`, packId, sourceId: `${packId}/feed` });
      }
      await addKept(new Date(Date.UTC(2026, 11, 1)), { title: "Newest" });
      const entries = await entriesOf(await respondSite());
      expect(entries).toHaveLength(FEED_SIZE);
      expect(entries[0]?.title).toBe("Newest");
      expect(entries.at(-1)?.title).toBe("Item 1");

      await db.update(packs).set({ archivedAt: new Date() });
      const empty = await respondSite();
      expect(empty.status).toBe(200);
      expect(await entriesOf(empty)).toEqual([]);
    });

    it("has no axis to ask for: each pack has its own", async () => {
      expect((await respondSite("fr", "axis=components")).status).toBe(404);
      expect((await respondSite("fr", "axis=")).status).toBe(404);
      expect((await respondSite("fr", "utm_source=x")).status).toBe(200);
    });
  });
});

describe("the feed addresses", () => {
  it("are one for the site, one per pack and one per axis", () => {
    expect(publicSiteFeedPath("en")).toBe("/en/feed.xml");
    expect(publicFeedPath("en", "salesforce")).toBe("/en/packs/salesforce/feed.xml");
    expect(publicFeedPath("en", "salesforce", "ia-agents")).toBe("/en/packs/salesforce/feed.xml?axis=ia-agents");
  });
});

describe("the feed announcement", () => {
  it("adds a link rel=alternate to the metadata of a page for each of its feeds", () => {
    const metadata = publicMetadata({
      locale: "fr",
      pathFor: (locale) => `/${locale}/packs/salesforce`,
      title: "Salesforce · Vigie",
      description: "D",
      type: "website",
      feeds: [
        { path: "/fr/packs/salesforce/feed.xml?axis=ia", title: "Salesforce, IA : flux RSS" },
        { path: "/fr/packs/salesforce/feed.xml", title: "Salesforce : flux RSS" },
      ],
      origin: ORIGIN,
    });

    expect(metadata.alternates?.types).toEqual({
      "application/rss+xml": [
        { url: `${ORIGIN}/fr/packs/salesforce/feed.xml?axis=ia`, title: "Salesforce, IA : flux RSS" },
        { url: `${ORIGIN}/fr/packs/salesforce/feed.xml`, title: "Salesforce : flux RSS" },
      ],
    });
  });
});
