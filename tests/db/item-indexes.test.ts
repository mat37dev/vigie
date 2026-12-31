import type { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runCollect } from "@/collect/run";
import type { Db } from "@/db/client";
import * as schema from "@/db/schema";
import { listInbox } from "@/inbox/queries";
import { listFeedItems } from "@/public/feed";
import { todayIn } from "@/public/calendar";
import { getPublicPack, listLatestPublicItems, listPublicItems } from "@/public/queries";
import { listShowcase } from "@/public/showcase";
import { listRetained } from "@/retained/queries";
import { getPackStats, listFirstCollected } from "@/stats/queries";
import { getToday } from "@/today/queries";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addPack, addUser } from "../helpers/inbox";

/*
 * Each index must match the query it was made for: same expression, same direction, same place for the nulls. A
 * near miss is silently ignored by Postgres, so these tests take the statements the app really sends and read
 * their plan. Sequential scans are discouraged, so that the plan does not depend on the few rows of the test. For a
 * list, so are bitmap scans and sorts: an index that gives the order of the list leaves no sort in its plan.
 */

type Statement = { query: string; params: unknown[] };

let db: Db;
let client: PGlite;
let statements: Statement[] = [];

beforeAll(async () => {
  client = (await createTestDb() as unknown as { $client: PGlite }).$client;
  const logger = { logQuery: (query: string, params: unknown[]) => void statements.push({ query, params }) };
  db = drizzle(client, { schema, logger });

  await addUser(db, "ada");
  for (const pack of ["web", "crm"]) {
    await addPack(db, pack, [{ key: "feed", owner: "ada", showcase: true }]);
  }
  // Two packs over 100 days, one item in four in each state, one in ten without a publication date.
  await db.execute(sql`
    insert into items (pack_id, source_id, url, url_hash, title, excerpt, lang, published_at, collected_at, state, decided_by, decided_at)
    select pack, pack || '/feed', 'https://example.com/' || n, 'hash-' || n, 'Post ' || n, 'An excerpt', 'en',
      case when n % 10 > 0 then at - interval '1 day' end, at, state,
      case when state in ('discarded', 'retained') then 'ada' end,
      case when state in ('discarded', 'retained') then at + interval '1 hour' end
    from (
      select n, now() - n * interval '1 hour' as at, (array['web', 'crm'])[1 + n % 2] as pack,
        (array['new', 'filtered', 'discarded', 'retained'])[1 + (n / 2) % 4] as state
      from generate_series(1, 2400) as n
    ) as generated
  `);
  await db.execute(sql`
    insert into item_sheets (item_id, summary, summary_lang, author_identity, intention, freshness, evidence,
      cross_checked, relevance, impact, impact_note, axis)
    select id, 'Summary', 'en', true, true, true, true, true, true, 'low', 'Note', 'axis' from items where state = 'retained'
  `);
  await db.execute(sql`insert into item_reads (item_id, user_id) select id, 'ada' from items where state = 'new'`);
  await client.exec("analyze; set enable_seqscan = off;");
});

afterAll(async () => {
  await closeTestDb(db);
});

/** The plans of the statements `run` sends that match `about`, planned with their own parameters. */
async function plansOf(run: () => Promise<unknown>, about: RegExp): Promise<string[]> {
  statements = [];
  await run();
  const sent = statements.filter(({ query }) => about.test(query));
  const plans: string[] = [];
  for (const { query, params } of sent) {
    const { rows } = await client.query<{ "QUERY PLAN": string }>(`explain ${query}`, params);
    plans.push(rows.map((row) => row["QUERY PLAN"]).join("\n"));
  }
  return plans;
}

/** The plan of the list `run` reads, with bitmap scans and sorts discouraged. */
async function listPlanOf(run: () => Promise<unknown>): Promise<string> {
  await client.exec("set enable_sort = off; set enable_bitmapscan = off;");
  try {
    return await planOf(run, /from "items".* limit /);
  } finally {
    await client.exec("reset enable_sort; reset enable_bitmapscan;");
  }
}

/** The plan of the only statement `run` sends that matches `about`. */
async function planOf(run: () => Promise<unknown>, about: RegExp): Promise<string> {
  const plans = await plansOf(run, about);
  expect(plans).toHaveLength(1);
  return plans[0];
}

const now = new Date();

describe("indexes on the items", () => {
  it("the statistics of a pack read their window and its first item by collection date", async () => {
    const pack = await getPublicPack(db, "web");
    const plans = await plansOf(async () => {
      const firstCollectedAt = (await listFirstCollected(db, ["web"])).get("web") ?? null;
      const parts = ["daily", "byAxis", "funnel", "langs", "rising"] as const;
      await getPackStats(db, { pack: pack!, firstCollectedAt, today: todayIn(now), days: 7, parts });
    }, /"collected_at"/);

    expect(plans).toHaveLength(5);
    for (const plan of plans) {
      expect(plan).toContain("items_pack_id_collected_at_idx");
    }
  });

  it.each([
    ["the public list", () => listPublicItems(db, { packId: "web", page: 1 })],
    ["the latest kept items", () => listLatestPublicItems(db, 1, "web")],
    ["the retained page", () => listRetained(db, { packId: "web", page: 1 })],
    [
      "the feed",
      async () => {
        const pack = await getPublicPack(db, "web");
        const texts = { title: "Web", digest: "Digest", article: "Article" };
        return listFeedItems(db, pack!, { locale: "en", origin: "https://example.com", texts });
      },
    ],
  ])("%s follows the decision date without a sort", async (_name, run) => {
    const plan = await listPlanOf(run);

    expect(plan).toContain("items_retained_pack_id_decided_at_idx");
    expect(plan).not.toMatch(/\bSort\b/);
  });

  it.each([
    ["the official feed", () => listShowcase(db, { packId: "web", page: 1 })],
    ["the inbox", () => listInbox(db, { packId: "web", page: 1, readerId: "ada" })],
  ])("%s follows the publication date, else the collection date, without a sort", async (_name, run) => {
    const plan = await listPlanOf(run);

    expect(plan).toContain("items_pack_id_shown_at_idx");
    // The names of the other sources of an item are sorted in a subquery of their own: only the list matters here.
    expect(plan).not.toMatch(/Sort Key: .*published_at/);
  });

  it("the rhythm of the week reads the decisions of the member", async () => {
    const plan = await planOf(() => getToday(db, { id: "ada", handle: "ada" }, now), /"decided_by" = /);

    expect(plan).toContain("items_decided_by_decided_at_idx");
  });

  it("the purge reads the old filtered items only", async () => {
    const plan = await planOf(
      () => runCollect(db, [], { now: () => now } as Parameters<typeof runCollect>[2]),
      /^delete from "items"/,
    );

    expect(plan).toContain("items_filtered_collected_at_idx");
  });

  it("the deletion of an item finds its reads by item", async () => {
    // The statement of the foreign key, which Postgres runs by itself for each deleted item.
    const { rows } = await client.query<{ "QUERY PLAN": string }>("explain delete from only item_reads where item_id = $1", [1]);

    expect(rows.map((row) => row["QUERY PLAN"]).join("\n")).toContain("item_reads_item_id_idx");
  });
});
