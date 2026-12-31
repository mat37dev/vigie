import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import type { ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import HomePage from "@/app/[locale]/page";
import PackNewsPage from "@/app/[locale]/packs/[id]/page";
import SelectionPage from "@/app/[locale]/packs/[id]/selection/page";
import TrendsPage from "@/app/[locale]/packs/[id]/trends/page";
import type { Db } from "@/db/client";
import * as schema from "@/db/schema";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack } from "../helpers/inbox";

/*
 * How much the public pages read. Each page is rendered whole, header included, and the statements it sends are
 * counted against a budget. A budget is a ceiling with room for two more statements, not the exact count: a block
 * added to a page fits in, a page that reads the same thing for each block again does not. When a new block really
 * needs more, raise the budget in the same change.
 */

const HOME_BUDGET = { site: 7, perPack: 4 };
const NEWS_BUDGET = 13;
const TRENDS_BUDGET = 9;
const SELECTION_BUDGET = 8;

const request = vi.hoisted(() => ({ db: null as unknown, id: 0 }));

vi.mock("@/db/client", () => ({ getDb: () => request.db }));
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
      await addItem(db, pack, { title: `${pack} lwc ${index}`, collectedAt: hoursAgo(20 * index + 1), axes: ["components"] });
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
      });
    }
  }
});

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

const packProps = (query: Record<string, string> = {}) => ({
  params: Promise.resolve({ locale: "en", id: "crm" }),
  searchParams: Promise.resolve(query),
});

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

  it("the trends of a pack", async () => {
    const { html, sent } = await visit(TrendsPage(packProps()));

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
