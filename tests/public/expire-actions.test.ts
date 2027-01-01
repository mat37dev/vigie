import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addLink } from "@/app/[locale]/app/add/actions";
import { createArticle, saveArticle } from "@/app/[locale]/app/articles/actions";
import { saveDigest, startDigest } from "@/app/[locale]/app/digests/actions";
import {
  discard,
  discardMany,
  keep,
  markRead,
  markShownRead,
  markUnread,
  previewSource,
  returnToInbox,
  undo,
  updateSheet,
} from "@/app/[locale]/app/inbox/actions";
import { rescue, reviewWeek } from "@/app/[locale]/app/sources/filtered/actions";
import { review } from "@/app/[locale]/app/items/[id]/actions";
import type { Db } from "@/db/client";
import * as schema from "@/db/schema";
import { listShowcase } from "@/public/showcase";
import { getPublicItem, listPublicItems } from "@/public/queries";
import { listPublishedArticles, getPublishedArticle } from "@/articles/queries";
import { getFilterSample } from "@/filter-sample/queries";
import { getPublishedDigest } from "@/digests/queries";
import { getSiteTotals } from "@/stats/queries";
import { lastDiscard } from "@/inbox/queries";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack, addUser } from "../helpers/inbox";

/*
 * What a member removes must leave the public pages at once. The pages are cached, so every action that changes
 * something public must expire them, after its last write: an entry filled in between would hold the old data. The
 * actions run for real, against a test database; only Next.js and the session are stood in for.
 */

const app = vi.hoisted(() => ({
  db: null as unknown,
  user: null as { id: string; email: string; name: string; handle: string } | null,
  /** In order: each write sent to the database, and each expiry of a tag. */
  events: [] as string[],
}));

vi.mock("@/db/client", () => ({ getDb: () => app.db }));
vi.mock("@/auth/session", () => ({ getSessionUser: async () => app.user, loginPath: (locale: string) => `/${locale}/login` }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined, updateTag: (tag: string) => void app.events.push(`expire ${tag}`) }));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`REDIRECT ${path}`);
  },
}));
// What runs after the response, a Discord message, changes nothing public.
vi.mock("next/server", () => ({ after: () => undefined }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));

const PACK = "salesforce";
const MEMBER = { id: "ada", email: "ada@example.com", name: "Ada", handle: "ada" };
const SHEET = {
  summary: "What changed.",
  summaryLang: "en",
  authorIdentity: "yes",
  intention: "yes",
  freshness: "yes",
  evidence: "yes",
  crossChecked: "no",
  relevance: "yes",
  impact: "low",
  impactNote: "Why.",
  axis: "components",
};

let db: Db;

beforeEach(async () => {
  const client = (await createTestDb() as unknown as { $client: PGlite }).$client;
  const logQuery = (query: string) => {
    if (/^\s*(insert|update|delete)\b/i.test(query)) app.events.push("write");
  };
  db = drizzle(client, { schema, logger: { logQuery } });
  app.db = db;
  app.user = MEMBER;
  await addPack(db, PACK, [{ key: "feed", showcase: true }]);
  await addUser(db, MEMBER.id);
});

afterEach(async () => {
  await closeTestDb(db);
});

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries({ locale: "en", ...values })) data.set(name, value);
  return data;
}

/** Runs an action as Next.js does, a redirect being a normal end, and gives what it wrote and expired. */
async function run(action: () => Promise<unknown>): Promise<string[]> {
  app.events = [];
  try {
    await action();
  } catch (error) {
    if (!(error instanceof Error && error.message.startsWith("REDIRECT "))) throw error;
  }
  return app.events;
}

async function addKept(): Promise<number> {
  const itemId = await addItem(db, PACK, { state: "retained", decidedAt: new Date(), decidedBy: MEMBER.id });
  await db.insert(schema.itemSheets).values({
    itemId,
    summary: "Before.",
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
    updatedBy: MEMBER.id,
  });
  return itemId;
}

async function addArticle(state: "draft" | "published"): Promise<string> {
  const [row] = await db
    .insert(schema.articles)
    .values({ packId: PACK, slug: "first", title: "First", body: "Text.", lang: "en", state, updatedBy: MEMBER.id, publishedAt: state === "published" ? new Date() : null })
    .returning({ id: schema.articles.id });
  return String(row.id);
}

async function addDigest(state: "draft" | "published"): Promise<string> {
  const [row] = await db
    .insert(schema.digests)
    .values({ packId: PACK, week: "2026-12-14", title: "First", body: "Text.", lang: "en", state, updatedBy: MEMBER.id, publishedAt: state === "published" ? new Date() : null })
    .returning({ id: schema.digests.id });
  return String(row.id);
}

const inFeed = async () => (await listShowcase(db, { packId: PACK, page: 1 })).total;
const inSelection = async () => (await listPublicItems(db, { packId: PACK, page: 1 })).total;

type Case = { prepare: () => Promise<() => Promise<unknown>>; seen: () => Promise<unknown>; after: unknown };

const CHANGES: Record<string, Case> = {
  "keep an item": {
    prepare: async () => {
      const item = String(await addItem(db, PACK));
      return () => keep(null, form({ item, ...SHEET }));
    },
    seen: inSelection,
    after: 1,
  },
  "keep an item, then go back to the inbox": {
    prepare: async () => {
      const item = String(await addItem(db, PACK));
      return () => keep(null, form({ item, returnTo: "/en/app/inbox", ...SHEET }));
    },
    seen: inSelection,
    after: 1,
  },
  "correct a sheet": {
    prepare: async () => {
      const item = String(await addKept());
      return () => updateSheet(null, form({ item, ...SHEET }));
    },
    seen: async () => (await listPublicItems(db, { packId: PACK, page: 1 })).items[0].summary,
    after: "What changed.",
  },
  "put a kept item back in the inbox": {
    prepare: async () => {
      const item = String(await addKept());
      return () => returnToInbox(form({ item }));
    },
    seen: inSelection,
    after: 0,
  },
  "put a kept item back, then go to another page": {
    prepare: async () => {
      const item = String(await addKept());
      return () => returnToInbox(form({ item, returnTo: "/en/app/retained" }));
    },
    seen: async () => (await db.select({ id: schema.items.id }).from(schema.items).where(eq(schema.items.state, "retained"))).length,
    after: 0,
  },
  "discard an item of the official feed": {
    prepare: async () => {
      const item = String(await addItem(db, PACK));
      return () => discard(form({ item }));
    },
    seen: inFeed,
    after: 0,
  },
  "discard several items": {
    prepare: async () => {
      const items = [await addItem(db, PACK), await addItem(db, PACK)].join(",");
      return () => discardMany(form({ pack: PACK, items }));
    },
    seen: inFeed,
    after: 0,
  },
  "undo a discard": {
    prepare: async () => {
      const item = await addItem(db, PACK);
      await discard(form({ item: String(item) }));
      const last = await lastDiscard(db, { packId: PACK, userId: MEMBER.id, since: new Date(0) });
      return () => undo(null, form({ kind: "discard", id: String(last?.id), key: "k" }));
    },
    seen: inFeed,
    after: 1,
  },
  "rescue an item the filter set aside": {
    prepare: async () => {
      const item = String(await addItem(db, PACK, { state: "filtered" }));
      await getFilterSample(db, PACK, new Date());
      return () => rescue(form({ item }));
    },
    seen: inFeed,
    after: 1,
  },
  "add an item by hand": {
    prepare: async () => () =>
      addLink(null, form({ pack: PACK, url: "https://example.org/a", title: "A page", sourceLabel: "A site", lang: "en" })),
    seen: async () => (await getSiteTotals(db)).collected,
    after: 1,
  },
  "publish an article": {
    prepare: async () => {
      const article = await addArticle("draft");
      return () => saveArticle(null, form({ article, intent: "publish", title: "First", body: "Text.", lang: "en", slug: "first" }));
    },
    seen: async () => (await listPublishedArticles(db, PACK, 1)).total,
    after: 1,
  },
  "correct a published article": {
    prepare: async () => {
      const article = await addArticle("published");
      return () => saveArticle(null, form({ article, title: "First", body: "Corrected.", lang: "en" }));
    },
    seen: async () => (await getPublishedArticle(db, PACK, "first"))?.body,
    after: "Corrected.",
  },
  "publish a digest": {
    prepare: async () => {
      const digest = await addDigest("draft");
      return () => saveDigest(null, form({ digest, intent: "publish", title: "First", body: "Text.", lang: "en" }));
    },
    seen: async () => (await getPublishedDigest(db, PACK, "2026-12-14", "en"))?.title,
    after: "First",
  },
  "correct a published digest": {
    prepare: async () => {
      const digest = await addDigest("published");
      return () => saveDigest(null, form({ digest, title: "First", body: "Corrected.", lang: "en" }));
    },
    seen: async () => (await getPublishedDigest(db, PACK, "2026-12-14", "en"))?.body,
    after: "Corrected.",
  },
};

describe("a member action that changes the public pages expires them", () => {
  it.each(Object.entries(CHANGES))("%s", async (_name, { prepare, seen, after }) => {
    const act = await prepare();
    const before = await seen().catch(() => undefined);

    const events = await run(act);

    expect(await seen()).toEqual(after);
    expect(after).not.toEqual(before);
    expect(events).toContain("write");
    expect(events.at(-1), "expired after the last write").toBe("expire public");
  });

  it("also when the action fails after it started: what it wrote may be saved", async () => {
    const item = String(await addItem(db, PACK));
    app.db = new Proxy(db, {
      get: (target, key) => {
        if (key === "update") {
          return () => {
            throw new Error("connection lost");
          };
        }
        return Reflect.get(target, key);
      },
    });

    await expect(run(() => discard(form({ item })))).rejects.toThrow("connection lost");
    expect(app.events).toEqual(["expire public"]);
  });
});

describe("an action that changes nothing public leaves the cache alone", () => {
  it("for a caller without a session, whatever the action", async () => {
    const item = String(await addKept());
    const article = await addArticle("published");
    const digest = await addDigest("published");
    app.user = null;

    for (const act of [
      () => keep(null, form({ item, ...SHEET })),
      () => updateSheet(null, form({ item, ...SHEET })),
      () => returnToInbox(form({ item })),
      () => discard(form({ item })),
      () => discardMany(form({ pack: PACK, items: item })),
      () => rescue(form({ item })),
      () => reviewWeek(form({ pack: PACK, week: "2026-12-14" })),
      () => undo(null, form({ kind: "discard", id: "1" })),
      () => addLink(null, form({ pack: PACK, url: "https://example.org/a", title: "A page", sourceLabel: "A site", lang: "en" })),
      () => saveArticle(null, form({ article, title: "First", body: "Corrected.", lang: "en" })),
      () => saveDigest(null, form({ digest, title: "First", body: "Corrected.", lang: "en" })),
    ]) {
      expect(await run(act)).toEqual([]);
    }
    expect((await getPublicItem(db, Number(item)))?.summary).toBe("Before.");
  });

  it("for what only the members see: read marks, previews, reviews and drafts just started", async () => {
    const item = String(await addItem(db, PACK));
    const kept = String(await addKept());
    await addItem(db, PACK, { state: "filtered" });
    const { week } = await getFilterSample(db, PACK, new Date());

    for (const act of [
      () => markRead(form({ item })),
      () => markUnread(form({ item })),
      () => markShownRead(form({ pack: PACK, item })),
      () => previewSource(null, form({ pack: PACK, source: `${PACK}/feed` })),
      () => review(null, form({ item: kept, intent: "request", note: "Please check" })),
      () => createArticle(null, form({ pack: PACK, title: "A draft", lang: "en" })),
      () => startDigest(form({ pack: PACK, lang: "en" })),
      () => reviewWeek(form({ pack: PACK, week })),
    ]) {
      expect((await run(act)).filter((event) => event !== "write")).toEqual([]);
    }
  });
});
