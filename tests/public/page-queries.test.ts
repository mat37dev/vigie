import type { PGlite } from "@electric-sql/pglite";
import { and, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import type { ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import ItemPage from "@/app/[locale]/items/[id]/page";
import SiteMethodPage from "@/app/[locale]/method/page";
import { GET as siteRssFeed } from "@/app/[locale]/feed.xml/route";
import HomePage, { generateMetadata as generateHomeMetadata } from "@/app/[locale]/page";
import ArticlePage from "@/app/[locale]/packs/[id]/articles/[slug]/page";
import ArticlesPage from "@/app/[locale]/packs/[id]/articles/page";
import { GET as calendarFeed } from "@/app/[locale]/packs/[id]/calendar.ics/route";
import CalendarPage from "@/app/[locale]/packs/[id]/calendar/page";
import DecisionPage from "@/app/[locale]/packs/[id]/decision/page";
import DigestPage from "@/app/[locale]/packs/[id]/digests/[slug]/page";
import DigestsPage from "@/app/[locale]/packs/[id]/digests/page";
import { GET as rssFeed } from "@/app/[locale]/packs/[id]/feed.xml/route";
import MethodPage from "@/app/[locale]/packs/[id]/method/page";
import PackNewsPage, { generateMetadata as generateNewsMetadata } from "@/app/[locale]/packs/[id]/page";
import SelectionPage, { generateMetadata as generateSelectionMetadata } from "@/app/[locale]/packs/[id]/selection/page";
import TrendsPage from "@/app/[locale]/packs/[id]/trends/page";
import sitemap from "@/app/sitemap";
import type { Db } from "@/db/client";
import * as schema from "@/db/schema";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack } from "../helpers/inbox";
import { makePack } from "../helpers/packs";
import { cacheEntries, emptyCache, nextCache } from "../helpers/use-cache";

/*
 * How much the public pages read. Each page is rendered whole, header included, and the statements it sends are
 * counted against a budget. A budget is a ceiling with room for two more statements, not the exact count: a block
 * added to a page fits in, a page that reads the same thing for each block again does not. When a new block really
 * needs more, raise the budget in the same change.
 *
 * The budgets are those of a visit that finds the cache empty. A second visit reads nothing at all, and an address
 * that names nothing leaves nothing in the cache.
 */

const HOME_BUDGET = { site: 7, perPack: 4 };
const NEWS_BUDGET = 13;
const TRENDS_BUDGET = 9;
const SELECTION_BUDGET = 8;

const request = vi.hoisted(() => ({ db: null as unknown, id: 0 }));

vi.mock("@/db/client", () => ({ getDb: () => request.db }));
vi.mock("next/cache", async () => (await import("../helpers/use-cache")).nextCache);
vi.mock("@/public/cached-packs", async (original) => (await import("../helpers/use-cache")).remember(await original<object>()));
vi.mock("@/public/cached", async (original) => (await import("../helpers/use-cache")).remember(await original<object>()));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("next/server", () => ({ connection: async () => undefined }));
// Outside a request `cache` remembers nothing: this one does, until the next render.
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  cache: (load: (...args: unknown[]) => unknown) => {
    let known = { id: -1, results: new Map<string, unknown>() };
    return (...args: unknown[]) => {
      if (known.id !== request.id) known = { id: request.id, results: new Map() };
      const key = JSON.stringify(args);
      if (!known.results.has(key)) known.results.set(key, load(...args));
      return known.results.get(key);
    };
  },
}));
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  const { default: messages } = await import("../../messages/en.json");
  return {
    getLocale: async () => "en",
    getTranslations: async ({ namespace }: { namespace: string }) =>
      createTranslator({ locale: "en", messages, namespace: namespace as never }),
  };
});

const HOUR = 60 * 60 * 1000;
const hoursAgo = (hours: number) => new Date(Date.now() - hours * HOUR);
const PACKS = ["crm", "web"];

let db: Db;
let statements: string[] = [];
let keptId = 0;
let unsortedId = 0;

beforeAll(async () => {
  const client = (await createTestDb() as unknown as { $client: PGlite }).$client;
  const logger = {
    logQuery: (query: string, params: unknown[]) => void statements.push(`${query} -- ${JSON.stringify(params)}`),
  };
  db = drizzle(client, { schema, logger });
  request.db = db;

  // More than a page of items in the official feed, more kept items than the pages show, and 20 days of data.
  for (const pack of PACKS) {
    await addPack(db, pack, [{ key: "feed", showcase: true }, { key: "press" }]);
    for (let index = 0; index < 25; index += 1) {
      unsortedId = await addItem(db, pack, { title: `${pack} lwc ${index}`, collectedAt: hoursAgo(20 * index + 1), axes: ["components"] });
    }
    for (let index = 0; index < 4; index += 1) {
      const itemId = await addItem(db, pack, {
        sourceKey: "press",
        title: `${pack} kept ${index}`,
        state: "retained",
        collectedAt: hoursAgo(20 * index + 2),
        decidedAt: hoursAgo(index),
      });
      await db.insert(schema.itemSheets).values({
        itemId,
        summary: "What changed.",
        summaryLang: "en",
        authorIdentity: true,
        intention: true,
        freshness: true,
        evidence: true,
        crossChecked: false,
        relevance: true,
        impact: "low",
        impactNote: "",
        axis: "components",
        tags: ["flow"],
      });
      if (pack === "crm") keptId = itemId;
    }
    const published = { packId: pack, body: "Text.", lang: "en", state: "published", publishedAt: hoursAgo(1) } as const;
    await db.insert(schema.articles).values({ ...published, slug: "first", title: `${pack} article` });
    await db.insert(schema.articles).values({ ...published, slug: "draft", title: "Draft", state: "draft", publishedAt: null });
    await db.insert(schema.digests).values({ ...published, week: "2026-12-14", title: `${pack} digest` });
    const { config } = makePack(pack, []);
    await db.update(schema.packs).set({
      config: {
        ...config,
        decision: { status: "draft", date: "2026-12-20", text: { fr: "Oui.", en: "Yes." }, evidence: [`/en/items/${keptId}`] },
      },
    }).where(eq(schema.packs.id, pack));
  }
});

// The cache of a site that nobody visited yet.
beforeEach(() => emptyCache());

afterAll(async () => {
  await closeTestDb(db);
});

/** Renders a page to the end, as for one request, and returns its markup and the statements it sent. */
async function visit(page: ReactNode | Promise<ReactNode>): Promise<{ html: string; sent: string[] }> {
  request.id += 1;
  statements = [];
  let failure: unknown;
  const stream = await renderToReadableStream(await page, { onError: (error) => void (failure ??= error) });
  await stream.allReady;
  const html = await new Response(stream).text();
  if (failure) throw failure;
  return { html, sent: statements };
}

/** Fails with the statements in the message, so that the one too many can be found. */
function expectWithin(sent: string[], budget: number) {
  const list = sent.map((statement, index) => `${index + 1}. ${statement}`).join("\n");
  expect(sent.length, `${sent.length} statements for a budget of ${budget}:\n${list}`).toBeLessThanOrEqual(budget);
  expect(sent.filter((statement, index) => sent.indexOf(statement) !== index), "read twice").toEqual([]);
}

const packProps = (query: Record<string, string> = {}, params: { id?: string; slug?: string } = {}) => ({
  params: Promise.resolve({ locale: "en", id: "crm", slug: "", ...params }),
  searchParams: Promise.resolve(query),
});

/** What a file address (a feed, the sitemap) answers, and the statements it sent. */
async function fetchFile(answer: () => Promise<unknown>): Promise<{ html: string; sent: string[] }> {
  request.id += 1;
  statements = [];
  const result = await answer();
  const text = result instanceof Response ? await result.text() : JSON.stringify(result);
  // The calendar feed is stamped with the time it was asked for.
  return { html: text.replace(/DTSTAMP:\w+/g, "DTSTAMP"), sent: statements };
}

const NO_REQUEST = new Request("http://localhost/");
const asking = (query: string) => new Request(`http://localhost/feed.xml?${query}`);

/** Every public address, with a text it shows. */
const PUBLIC_ADDRESSES: Array<[name: string, text: string, open: () => Promise<{ html: string; sent: string[] }>]> = [
  ["the home page", "crm kept 0", () => visit(HomePage())],
  ["the shared method page", "crm", () => visit(SiteMethodPage())],
  ["the news", "crm lwc 19", () => visit(PackNewsPage(packProps()))],
  ["the second page of the news", "crm lwc 24", () => visit(PackNewsPage(packProps({ page: "2" })))],
  ["the selection", "crm kept 3", () => visit(SelectionPage(packProps()))],
  ["the selection of a tag", "crm kept 3", () => visit(SelectionPage(packProps({ tag: "flow" })))],
  ["the selection of a period", "crm kept 3", () => visit(SelectionPage(packProps({ period: "7d" })))],
  ["the calendar", "Key dates", () => visit(CalendarPage(packProps()))],
  ["the digests", "crm digest", () => visit(DigestsPage(packProps()))],
  ["a digest", "crm digest", () => visit(DigestPage(packProps({}, { slug: "2026-12-14-en" })))],
  ["the articles", "crm article", () => visit(ArticlesPage(packProps()))],
  ["an article", "crm article", () => visit(ArticlePage(packProps({}, { slug: "first" })))],
  ["the trends", 'data-chart="langs"', () => visit(TrendsPage(packProps()))],
  ["the trends over 90 days", 'data-chart="langs"', () => visit(TrendsPage(packProps({ window: "90" })))],
  ["the method of a pack", "Source feed", () => visit(MethodPage(packProps()))],
  ["the decision", "crm kept 3", () => visit(DecisionPage(packProps()))],
  ["an item", "crm kept 3", () => visit(ItemPage(packProps({}, { id: String(keptId) })))],
  ["the RSS feed", "crm kept 3", () => fetchFile(() => rssFeed(NO_REQUEST, packProps()))],
  ["the RSS feed of an axis", "crm kept 3", () => fetchFile(() => rssFeed(asking("axis=components"), packProps()))],
  ["the RSS feed of the site", "web kept 3", () => fetchFile(() => siteRssFeed(NO_REQUEST, packProps()))],
  ["the calendar feed", "BEGIN:VCALENDAR", () => fetchFile(() => calendarFeed(NO_REQUEST, packProps()))],
  ["the sitemap", "/en/packs/crm/articles/first", () => fetchFile(() => sitemap())],
];

describe("the statements of a public page", () => {
  it("the home page", async () => {
    const { html, sent } = await visit(HomePage());

    expect(html).toContain("crm kept 0");
    expect(html).toContain("web lwc 2");
    expect(html).not.toContain("web lwc 3");
    expectWithin(sent, HOME_BUDGET.site + HOME_BUDGET.perPack * PACKS.length);
  });

  it.each([
    ["the first page", {}],
    ["a filtered page", { axis: "components", format: "article" }],
  ])("the news of a pack, %s", async (_name, query) => {
    const { html, sent } = await visit(PackNewsPage(packProps(query)));

    expect(html).toContain("crm kept 1");
    expect(html).not.toContain("crm kept 2");
    expect(html).toContain("crm lwc 19");
    expect(html).toContain('data-chart="funnel"');
    expectWithin(sent, NEWS_BUDGET);
  });

  it.each([[{}], [{ window: "7" }], [{ window: "90" }]])("the trends of a pack, %o", async (query) => {
    const { html, sent } = await visit(TrendsPage(packProps(query)));

    expect(html).toContain('data-chart="langs"');
    expectWithin(sent, TRENDS_BUDGET);
  });

  it.each([
    ["whole", {}],
    ["filtered", { axis: "components", period: "7d" }],
  ])("the selection of a pack, %s", async (_name, query) => {
    const { html, sent } = await visit(SelectionPage(packProps(query)));

    expect(html).toContain("crm kept 3");
    expectWithin(sent, SELECTION_BUDGET);
  });
});

describe("the cache of the public pages", () => {
  it.each(PUBLIC_ADDRESSES)("%s reads nothing the second time", async (_name, text, open) => {
    const first = await open();
    const second = await open();

    expect(first.html).toContain(text);
    expect(first.sent.length).toBeGreaterThan(0);
    expect(second.sent).toEqual([]);
    expect(second.html).toBe(first.html);
  });

  it.each(PUBLIC_ADDRESSES)("%s reads the database again once the public pages are expired", async (_name, _text, open) => {
    await open();
    nextCache.updateTag("public");
    await cacheEntries();

    expect((await open()).sent.length).toBeGreaterThan(0);
  });

  it("expires every entry with the public tag, by itself within the hour, and holds no excerpt", async () => {
    for (const [, , open] of PUBLIC_ADDRESSES) await open();
    const entries = await cacheEntries();

    expect(entries.length).toBeGreaterThan(10);
    for (const { key, tags, life } of entries) {
      expect([...tags], key).toContain("public");
      expect(life?.expire, key).toBeLessThanOrEqual(60 * 60);
      expect(life?.revalidate, key).toBeLessThan(life?.expire ?? 0);
    }
    // The test helper gives every item this excerpt.
    expect(JSON.stringify(entries.map((entry) => entry.value))).not.toContain("An excerpt");
  });

  it("tags what belongs to one pack with it, and only it", async () => {
    await visit(TrendsPage(packProps()));
    await visit(ItemPage(packProps({}, { id: String(keptId) })));

    const owned = (await cacheEntries()).filter((entry) => [...entry.tags].some((tag) => tag.startsWith("pack:")));
    expect(owned.length).toBeGreaterThanOrEqual(2);
    for (const entry of owned) expect([...entry.tags].sort(), entry.key).toEqual(["pack:crm", "public"]);
  });

  it.each([
    ["a pack", () => visit(PackNewsPage(packProps({}, { id: "nope" })))],
    ["a malformed pack", () => visit(PackNewsPage(packProps({}, { id: "NO/PE" })))],
    ["an item", () => visit(ItemPage(packProps({}, { id: "999999" })))],
    ["an item that is not kept", () => visit(ItemPage(packProps({}, { id: String(unsortedId) })))],
    ["an article", () => visit(ArticlePage(packProps({}, { slug: "nope" })))],
    ["a draft", () => visit(ArticlePage(packProps({}, { slug: "draft" })))],
    ["a digest", () => visit(DigestPage(packProps({}, { slug: "2026-12-21-en" })))],
  ])("an address that names no %s is not found, reads nothing and adds nothing", async (_name, open) => {
    // The lists that say what exists are shared by every address.
    await visit(HomePage());
    await visit(ItemPage(packProps({}, { id: String(keptId) })));
    await expect(open()).rejects.toThrow("NOT_FOUND");
    const known = (await cacheEntries()).length;

    statements = [];
    await expect(open()).rejects.toThrow("NOT_FOUND");
    expect(statements).toEqual([]);
    expect((await cacheEntries()).length).toBe(known);
  });

  it("an unknown feed address is not found and adds nothing", async () => {
    await visit(HomePage());
    const known = (await cacheEntries()).length;

    for (const feed of [rssFeed, calendarFeed]) {
      const { sent } = await fetchFile(async () => {
        const response = await feed(NO_REQUEST, packProps({}, { id: "nope" }));
        expect(response.status).toBe(404);
        return response;
      });
      expect(sent).toEqual([]);
    }
    expect((await cacheEntries()).length).toBe(known);
  });

  it("an axis a feed does not have is not found, reads nothing and adds nothing", async () => {
    await visit(HomePage());
    const known = (await cacheEntries()).length;

    for (const query of ["axis=x1", "axis=x2", "axis=", "axis=components&axis=components"]) {
      for (const feed of [rssFeed, siteRssFeed]) {
        const { sent } = await fetchFile(async () => {
          const response = await feed(asking(query), packProps());
          expect(response.status, query).toBe(404);
          return response;
        });
        expect(sent, query).toEqual([]);
      }
    }
    expect((await cacheEntries()).length).toBe(known);
  });

  it("the parameters a feed does not know share one entry", async () => {
    await fetchFile(() => rssFeed(NO_REQUEST, packProps()));
    const known = (await cacheEntries()).length;

    expect((await fetchFile(() => rssFeed(asking("utm_source=a"), packProps()))).sent).toEqual([]);
    expect((await cacheEntries()).length).toBe(known);
  });

  it.each<[string, Array<Record<string, string>>, (query: Record<string, string>) => ReturnType<typeof visit>]>([
    ["pages past the last one", [{ page: "3" }, { page: "4" }, { page: "999" }], (query) => visit(PackNewsPage(packProps(query)))],
    ["unknown axes and formats", [{ axis: "x1" }, { format: "x2" }, { axis: "x3", format: "x4" }], (query) => visit(PackNewsPage(packProps(query)))],
    ["tags no sheet has", [{ tag: "t1" }, { tag: "t2" }, { tag: "t3", lang: "en" }], (query) => visit(SelectionPage(packProps(query)))],
    ["pages of a list past the last one", [{ page: "2" }, { page: "3" }], (query) => visit(ArticlesPage(packProps(query)))],
    ["periods the charts do not have", [{ window: "8" }, { window: "365" }, { window: "x" }, { window: "030" }], (query) => visit(TrendsPage(packProps(query)))],
  ])("free values in an address add nothing: %s", async (_name, queries, open) => {
    await open({});
    const known = (await cacheEntries()).length;

    for (const query of queries) {
      const { sent } = await open(query);
      expect(sent, JSON.stringify(query)).toEqual([]);
    }
    expect((await cacheEntries()).length).toBe(known);
  });

  it("combined filters are read from the database each time, without an entry", async () => {
    await visit(SelectionPage(packProps()));
    const known = (await cacheEntries()).length;

    for (let index = 0; index < 2; index += 1) {
      const { html, sent } = await visit(SelectionPage(packProps({ tag: "flow", lang: "en", period: "30d" })));
      expect(html).toContain("crm kept 3");
      expect(sent.length).toBeGreaterThan(0);
    }
    expect((await cacheEntries()).length).toBe(known);
  });
});

describe("the search of the selection", () => {
  it("is read from the database each time, within the budget, without an entry per text typed", async () => {
    await visit(SelectionPage(packProps()));
    const known = (await cacheEntries()).length;

    const queries: Array<Record<string, string>> = [
      { q: "kept" },
      { q: "KEPT crm" },
      { q: "kept", tag: "flow" },
      { q: "kept", page: "9" },
      { q: "nowhere" },
    ];
    for (const query of queries) {
      const { sent } = await visit(SelectionPage(packProps(query)));
      expect(sent.length, JSON.stringify(query)).toBeGreaterThan(0);
      expectWithin(sent, SELECTION_BUDGET);
    }
    expect((await cacheEntries()).length).toBe(known);
  });

  it("shows what matches, keeps the words in the field and in the links of the other filters", async () => {
    const { html } = await visit(SelectionPage(packProps({ q: "Kept-2", period: "30d" })));

    expect(html).toContain("crm kept 2");
    expect(html).not.toContain("crm kept 1");
    expect(html).toMatch(/<input[^>]*type="search"[^>]*name="q"[^>]*value="Kept-2"/);
    // The form of the search carries the period; the form of the tags carries the search.
    expect(html).toContain('<input type="hidden" name="period" value="30d"/>');
    expect(html).toContain('<input type="hidden" name="q" value="Kept-2"/>');
    expect(html).toContain('href="/en/packs/crm/selection?axis=components&amp;period=30d&amp;q=Kept-2"');
    expect(html).toContain('href="/en/packs/crm/selection?period=30d"');
  });

  it("says when nothing matches, and offers to search without the other filters", async () => {
    const alone = await visit(SelectionPage(packProps({ q: "<b>nowhere" })));
    expect(alone.html).toContain("No kept item matches “&lt;b&gt;nowhere”.");
    expect(alone.html).not.toContain("Search the whole selection");

    const filtered = await visit(SelectionPage(packProps({ q: "nowhere", tag: "flow" })));
    expect(filtered.html).toContain('href="/en/packs/crm/selection?q=nowhere">Search the whole selection');
  });

  it("answers the same for a word of the excerpt as for one found nowhere", async () => {
    // The test helper gives every item the excerpt "An excerpt".
    const secret = await visit(SelectionPage(packProps({ q: "excerpt" })));
    const nowhere = await visit(SelectionPage(packProps({ q: "nowhere" })));

    expect(secret.html.replaceAll("excerpt", "nowhere")).toBe(nowhere.html);
  });

  it("keeps its results out of the search engines, and only them", async () => {
    const robots = async (query: Record<string, string>) => (await generateSelectionMetadata(packProps(query))).robots;

    expect(await robots({ q: "kept" })).toEqual({ index: false });
    expect(await robots({ q: "kept", tag: "flow", page: "2" })).toEqual({ index: false });
    expect(await robots({ tag: "flow" })).toBeUndefined();
    expect(await robots({ q: " - " })).toBeUndefined();
  });
});

describe("the period of the trends", () => {
  const bars = (html: string, chart: string) => {
    const section = html.match(new RegExp(`<section data-chart="${chart}"[\\s\\S]*?</section>`))?.[0] ?? "";
    return [...section.matchAll(/<rect data-value="(\d+)"/g)].map((match) => Number(match[1]));
  };
  const total = (values: number[]) => values.reduce((sum, value) => sum + value, 0);
  const current = (html: string) => html.match(/<nav[^>]*aria-labelledby="trends-window"[\s\S]*?<\/nav>/)?.[0].match(/<a[^>]*aria-current="true"[^>]*>([^<]*)</)?.[1];

  it("applies to every chart, is marked in the switch and has a cache entry of its own", async () => {
    const week = await visit(TrendsPage(packProps({ window: "7" })));
    const month = await visit(TrendsPage(packProps()));
    const quarter = await visit(TrendsPage(packProps({ window: "90" })));

    expect([week, month, quarter].map(({ html }) => current(html))).toEqual(["7 days", "30 days", "90 days"]);
    // The items go 20 days back: the days before the first one are not drawn as days without any.
    expect(bars(week.html, "daily")).toHaveLength(7);
    for (const { html } of [month, quarter]) expect([21, 22]).toContain(bars(html, "daily").length);
    // 29 items over 21 days: the week holds a part of them, the other two all.
    expect(total(bars(week.html, "daily"))).toBeLessThan(29);
    for (const { html } of [month, quarter]) expect(total(bars(html, "daily"))).toBe(29);
    expect(bars(week.html, "funnel")[0]).toBe(total(bars(week.html, "daily")));
    expect(bars(month.html, "funnel")[0]).toBe(29);
    expect((await cacheEntries()).filter(({ key }) => key.startsWith("cachedTrends")).map(({ key }) => key.match(/,(\d+)\]/)?.[1])).toEqual(["7", "30", "90"]);
  });

  it("leads from each axis to the selection of that axis over the same period, and says the selection only has kept items", async () => {
    for (const [window, period] of [["7", "7d"], ["", "30d"], ["90", "90d"]]) {
      const { html } = await visit(TrendsPage(packProps({ window })));
      const section = html.match(/<section data-chart="axes"[\s\S]*?<\/section>/)?.[0] ?? "";

      expect(section).toContain(`href="/en/packs/crm/selection?axis=components&amp;period=${period}"`);
      expect(section).toContain("past the filter. See those the team kept");
      expect(section).toContain("only the items the team kept");
    }
  });

  it("says since when the pack has data when the period goes further back", async () => {
    const note = "data-partial";
    expect((await visit(TrendsPage(packProps({ window: "7" })))).html).not.toContain(note);
    expect((await visit(TrendsPage(packProps({ window: "90" })))).html).toContain(note);
  });
});

describe("what the team kept, on the trends", () => {
  /** The section, the last one of the page. */
  const section = (html: string) => html.slice(html.indexOf("data-kept-charts"));

  it("links each axis and tag to the selection over the same period, which has as many items as the bar says", async () => {
    for (const [window, period] of [["7", "7d"], ["", "30d"], ["90", "90d"]]) {
      const html = section((await visit(TrendsPage(packProps({ window })))).html);

      expect(html).toContain(`href="/en/packs/crm/selection?axis=components&amp;period=${period}"`);
      expect(html).toContain(`href="/en/packs/crm/selection?tag=flow&amp;period=${period}"`);
      expect(html).toContain('aria-label="Components: 4 items kept. Impact: high 0, medium 0, low 4. See them in the selection"');
      expect(html).toContain('aria-label="flow: 4 items kept. See them in the selection"');
      for (const [name, value] of [["tag", "flow"], ["axis", "components"]]) {
        expect((await visit(SelectionPage(packProps({ [name]: value, period })))).html).toContain("4 items out of 4");
      }
    }
  });

  it("follows a sheet corrected and an item put back in the inbox, once the public pages are expired", async () => {
    await visit(TrendsPage(packProps()));
    await db.update(schema.itemSheets).set({ impact: "high", tags: ["apex"] }).where(eq(schema.itemSheets.itemId, keptId));
    nextCache.updateTag("public");
    await cacheEntries();
    const corrected = section((await visit(TrendsPage(packProps()))).html);

    await db.update(schema.items).set({ state: "new" }).where(eq(schema.items.id, keptId));
    nextCache.updateTag("public");
    await cacheEntries();
    const returned = section((await visit(TrendsPage(packProps()))).html);

    await db.update(schema.items).set({ state: "retained" }).where(eq(schema.items.id, keptId));
    await db.update(schema.itemSheets).set({ impact: "low", tags: ["flow"] }).where(eq(schema.itemSheets.itemId, keptId));
    expect(corrected).toContain("4 items kept. Impact: high 1, medium 0, low 3");
    expect(corrected).toContain("apex: 1 item kept");
    expect(returned).toContain("3 items kept. Impact: high 0, medium 0, low 3");
    expect(returned).not.toContain("apex");
  });

  it("says when nothing was kept, ever or over the period, rather than draw empty charts", async () => {
    const kept = await db.select({ id: schema.items.id, decidedAt: schema.items.decidedAt }).from(schema.items)
      .where(and(eq(schema.items.packId, "crm"), eq(schema.items.state, "retained")));
    const ids = kept.map(({ id }) => id);

    await db.update(schema.items).set({ decidedAt: hoursAgo(24 * 20) }).where(inArray(schema.items.id, ids));
    const week = section((await visit(TrendsPage(packProps({ window: "7" })))).html);
    await db.update(schema.items).set({ state: "new" }).where(inArray(schema.items.id, ids));
    emptyCache();
    const never = section((await visit(TrendsPage(packProps()))).html);

    for (const { id, decidedAt } of kept) {
      await db.update(schema.items).set({ state: "retained", decidedAt }).where(eq(schema.items.id, id));
    }
    expect(week).toContain("No item was kept over the last 7 days");
    expect(week).toContain('href="/en/packs/crm/selection"');
    expect(never).toContain("has not kept any item yet");
    for (const html of [week, never]) expect(html).not.toMatch(/data-chart=|<svg/);
  });
});

describe("the selection over 90 days", () => {
  it("is read from the cache like the shorter periods, and marked in its filter", async () => {
    const { html } = await visit(SelectionPage(packProps({ period: "90d" })));

    expect(html).toContain("crm kept 3");
    expect(html).toMatch(/aria-current="true"[^>]*>90 days</);
    expect((await visit(SelectionPage(packProps({ period: "90d" })))).sent).toEqual([]);
  });
});

describe("the feeds a page announces", () => {
  type Announced = { alternates?: { types?: Record<string, unknown> | null } | null };
  const paths = ({ alternates }: Announced) =>
    (alternates?.types?.["application/rss+xml"] as Array<{ url: string; title: string }>).map(({ url, title }) => [new URL(url).pathname + new URL(url).search, title]);
  const pack = ["/en/packs/crm/feed.xml", "crm: RSS feed"];
  const axis = ["/en/packs/crm/feed.xml?axis=components", "crm, Components: RSS feed"];

  it("are the one of the site on the home page, linked on the page too", async () => {
    expect(paths(await generateHomeMetadata(packProps()))).toEqual([["/en/feed.xml", "Vigie: RSS feed of every pack"]]);
    expect((await visit(HomePage())).html).toContain('href="/en/feed.xml"');
  });

  it("are the one of the pack on its pages, after the one of the axis shown", async () => {
    for (const metadata of [generateNewsMetadata, generateSelectionMetadata]) {
      expect(paths(await metadata(packProps()))).toEqual([pack]);
      expect(paths(await metadata(packProps({ axis: "components" })))).toEqual([axis, pack]);
      expect(paths(await metadata(packProps({ axis: "nope" })))).toEqual([pack]);
    }
  });

  it("are all linked from the selection, each axis named as a feed for screen readers", async () => {
    const { html } = await visit(SelectionPage(packProps()));

    expect(html).toContain('href="/en/packs/crm/feed.xml"');
    expect(html).toMatch(/<a href="\/en\/packs\/crm\/feed\.xml\?axis=components"[^>]*aria-label="crm, Components: RSS feed"/);
  });
});
