import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { generateMetadata as articleMetadata } from "@/app/[locale]/packs/[id]/articles/[slug]/page";
import { GET as articleImage } from "@/app/[locale]/packs/[id]/articles/[slug]/preview.png/route";
import { generateMetadata as digestMetadata } from "@/app/[locale]/packs/[id]/digests/[slug]/page";
import { GET as digestImage } from "@/app/[locale]/packs/[id]/digests/[slug]/preview.png/route";
import { generateMetadata as packMetadata } from "@/app/[locale]/packs/[id]/page";
import { GET as packImage } from "@/app/[locale]/packs/[id]/preview.png/route";
import { generateMetadata as homeMetadata } from "@/app/[locale]/page";
import { GET as homeImage } from "@/app/[locale]/preview.png/route";
import type { Db } from "@/db/client";
import { articles, digests } from "@/db/schema";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addPack } from "../helpers/inbox";
import { cacheEntries, emptyCache, nextCache } from "../helpers/use-cache";

/*
 * The addresses of the preview images, asked directly as a robot does. The entry an image leaves in the cache is
 * named after the texts it was drawn with, which is how these tests read what an image says.
 */

const request = vi.hoisted(() => ({ db: null as unknown }));

vi.mock("@/db/client", () => ({ getDb: () => request.db }));
vi.mock("next/cache", async () => (await import("../helpers/use-cache")).nextCache);
vi.mock("@/public/cached-packs", async (original) => (await import("../helpers/use-cache")).remember(await original<object>()));
vi.mock("@/public/cached", async (original) => (await import("../helpers/use-cache")).remember(await original<object>()));
vi.mock("@/public/cached-preview", async (original) => (await import("../helpers/use-cache")).remember(await original<object>()));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("next/server", () => ({ connection: async () => undefined }));
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  const all = { fr: (await import("../../messages/fr.json")).default, en: (await import("../../messages/en.json")).default };
  return {
    getLocale: async () => "en",
    getTranslations: async ({ locale, namespace }: { locale: "fr" | "en"; namespace: string }) =>
      createTranslator({ locale, messages: all[locale], namespace: namespace as never }),
  };
});

const BODY = "A sentence of the text.";
let db: Db;

beforeAll(async () => {
  db = await createTestDb();
  request.db = db;
  await addPack(db, "crm");
});
afterAll(() => closeTestDb(db));

beforeEach(async () => {
  emptyCache();
  await db.delete(articles);
  await db.delete(digests);
  const row = { packId: "crm", body: BODY, lang: "fr", state: "published", publishedAt: new Date() } as const;
  await db.insert(articles).values([
    { ...row, slug: "first", title: "L'été des agents" },
    { ...row, slug: "secret", title: "Secret draft", state: "draft", publishedAt: null },
  ]);
  await db.insert(digests).values([
    { ...row, week: "2026-12-14", title: "Une semaine chargée" },
    { ...row, week: "2026-12-21", title: "Secret digest", state: "draft", publishedAt: null },
  ]);
});

const robot = () => new Request("http://localhost:3000/image");
const home = (locale: string) => homeImage(robot(), { params: Promise.resolve({ locale }) });
const pack = (locale: string, id: string) => packImage(robot(), { params: Promise.resolve({ locale, id }) });
const article = (slug: string, locale = "fr", id = "crm") => articleImage(robot(), { params: Promise.resolve({ locale, id, slug }) });
const digest = (slug: string, locale = "fr", id = "crm") => digestImage(robot(), { params: Promise.resolve({ locale, id, slug }) });

/** The texts of the images drawn since the cache was emptied. */
async function drawn(): Promise<unknown[]> {
  return (await cacheEntries())
    .filter((entry) => entry.key.startsWith("cachedPreview("))
    .map((entry) => JSON.parse(entry.key.slice("cachedPreview(".length, -1))[0]);
}

async function expectImage(response: Response) {
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("image/png");
  // Asked again each time: a copy kept on the way would outlive a correction or a withdrawal.
  expect(response.headers.get("cache-control")).toBe("public, max-age=0, must-revalidate");
  expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(5_000);
}

async function expectNothing(response: Response) {
  expect(response.status).toBe(404);
  expect(await response.text()).toBe("Not found");
  expect(await drawn()).toEqual([]);
}

describe("the preview images", () => {
  it("of the home page say what the site is, in the language of the address", async () => {
    await expectImage(await home("fr"));
    await expectImage(await home("en"));
    expect(await drawn()).toMatchObject([{ title: "Une veille technologique open source" }, { title: "An open-source tech watch" }]);
  });

  it("of a pack say its name and its question", async () => {
    await expectImage(await pack("en", "crm"));
    expect(await drawn()).toEqual([{ title: "crm", text: "A pack" }]);
  });

  it("of an article and a digest say their title, their kind and their pack, never their text", async () => {
    await expectImage(await article("first"));
    await expectImage(await digest("2026-12-14-fr", "en"));
    expect(await drawn()).toEqual([
      { name: "crm", label: "Article", title: "L'été des agents" },
      { name: "crm", label: "Digest", title: "Une semaine chargée" },
    ]);
  });

  it("are drawn once, even when a collection expires the public pages", async () => {
    await article("first");
    const before = (await cacheEntries()).find((entry) => entry.key.startsWith("cachedPreview("));
    nextCache.updateTag("public");
    await article("first");
    const after = (await cacheEntries()).filter((entry) => entry.key.startsWith("cachedPreview("));

    expect(after).toHaveLength(1);
    expect(after[0]).toBe(before);
  });

  it("follow a corrected title", async () => {
    await article("first");
    await db.update(articles).set({ title: "Corrected" }).where(eq(articles.slug, "first"));
    nextCache.updateTag("public");
    await article("first");

    expect(await drawn()).toContainEqual({ name: "crm", label: "Article", title: "Corrected" });
  });

  it("are gone once the article or the digest is withdrawn", async () => {
    await expectImage(await article("first"));
    await expectImage(await digest("2026-12-14-fr"));
    await db.update(articles).set({ state: "draft", publishedAt: null }).where(eq(articles.slug, "first"));
    await db.update(digests).set({ state: "draft", publishedAt: null }).where(and(eq(digests.packId, "crm"), eq(digests.week, "2026-12-14")));
    nextCache.updateTag("public");

    for (const response of [await article("first"), await digest("2026-12-14-fr")]) {
      expect(response.status).toBe(404);
      expect(await response.text()).toBe("Not found");
    }
  });

  it.each([
    ["a draft article", () => article("secret")],
    ["a draft digest", () => digest("2026-12-21-fr")],
    ["an unknown article", () => article("nothing")],
    ["a digest address that is not one", () => digest("not-a-week")],
    ["an unknown pack", () => pack("fr", "nothing")],
    ["an article of another pack", () => article("first", "fr", "nothing")],
    ["an unknown language", () => home("de")],
    ["an article in an unknown language", () => article("first", "de")],
  ])("answer %s with the same plain 404, and draw nothing", async (_what, ask) => {
    await expectNothing(await ask());
  });
});

describe("the metadata of the pages with a preview image", () => {
  const params = <P extends object>(values: P) => ({ params: Promise.resolve(values) });

  it.each([
    ["the home page", () => homeMetadata(params({ locale: "fr" })), "/fr", "Une veille technologique open source"],
    [
      "a pack, whatever the view",
      () => packMetadata({ ...params({ locale: "en", id: "crm" }), searchParams: Promise.resolve({ axis: "components", page: "2" }) }),
      "/en/packs/crm",
      "Vigie · crm · A pack",
    ],
    [
      "an article",
      () => articleMetadata(params({ locale: "fr", id: "crm", slug: "first" })),
      "/fr/packs/crm/articles/first",
      "Vigie · crm · Article · L'été des agents",
    ],
    [
      "a digest",
      () => digestMetadata(params({ locale: "fr", id: "crm", slug: "2026-12-14-fr" })),
      "/fr/packs/crm/digests/2026-12-14-fr",
      "Vigie · crm · Synthèse · Une semaine chargée",
    ],
  ])("announce that of %s with a large card", async (_what, load, path, alt) => {
    const metadata = await load();
    const url = `http://localhost:3000${path}/preview.png`;

    expect(metadata.openGraph?.images).toMatchObject([{ url, alt: expect.stringContaining(alt) }]);
    expect(metadata.twitter).toMatchObject({ card: "summary_large_image", images: [{ url }] });
  });
});
