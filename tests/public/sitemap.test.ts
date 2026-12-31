import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { articles, digests, items, itemSheets, packs, type NewItem } from "@/db/schema";
import { LOCALES } from "@/i18n/config";
import { publicMetadata } from "@/public/metadata";
import { publicItemPath } from "@/public/params";
import { listSitemapEntries } from "@/public/sitemap";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack, addUser } from "../helpers/inbox";

const ORIGIN = "https://vigie.example.org";
const PACK = "salesforce";

describe("listSitemapEntries", () => {
  let db: Db;

  beforeEach(async () => {
    db = await createTestDb();
    await addPack(db, PACK);
    await addUser(db, "alice");
  });

  afterEach(async () => {
    await closeTestDb(db);
  });

  async function addSheet(itemId: number, updatedAt?: Date): Promise<void> {
    await db.insert(itemSheets).values({
      itemId,
      summary: "A summary.",
      summaryLang: "en",
      authorIdentity: true,
      intention: true,
      freshness: true,
      evidence: true,
      crossChecked: true,
      relevance: true,
      impact: "high",
      impactNote: "Why.",
      axis: "components",
      authorId: "alice",
      ...(updatedAt ? { updatedAt } : {}),
    });
  }

  /** An item with a sheet, in the state given: an item sent back to the inbox keeps its sheet. */
  async function addSheeted(item: Partial<NewItem> = {}, sheetUpdatedAt?: Date): Promise<number> {
    const id = await addItem(db, item.packId ?? PACK, { state: "retained", decidedAt: new Date("2026-12-08T10:00:00Z"), ...item });
    await addSheet(id, sheetUpdatedAt);
    return id;
  }

  const entries = () => listSitemapEntries(db, ORIGIN);
  /** The paths of the sitemap, without the origin. */
  const paths = async () =>
    (await entries()).map((entry) => {
      expect(entry.url.startsWith(`${ORIGIN}/`), entry.url).toBe(true);
      return entry.url.slice(ORIGIN.length);
    });

  it("lists the home page, the method page and every page of a pack in both languages, even with nothing kept", async () => {
    const pages = ["", "/method", ...["", "/selection", "/calendar", "/digests", "/trends", "/method", "/articles"].map((tab) => `/packs/salesforce${tab}`)];

    expect((await paths()).sort()).toEqual(pages.flatMap((page) => [`/fr${page}`, `/en${page}`]).sort());
  });

  it("lists the decision page of the packs that have a decision, and of no other", async () => {
    await addPack(db, "design-web");
    const [pack] = await db.select().from(packs).where(eq(packs.id, "design-web"));
    const decision = { status: "draft" as const, date: "2027-03-30", text: { fr: "Oui", en: "Yes" }, evidence: [] };
    await db.update(packs).set({ config: { ...pack.config, decision } }).where(eq(packs.id, "design-web"));

    expect((await paths()).filter((path) => path.endsWith("/decision"))).toEqual([
      "/fr/packs/design-web/decision",
      "/en/packs/design-web/decision",
    ]);
  });

  it("lists the kept items and the published articles and digests in both languages, whatever language they are written in", async () => {
    const item = await addSheeted();
    await db.insert(digests).values({ packId: PACK, week: "2026-12-07", lang: "fr", title: "D", state: "published", publishedAt: new Date() });
    await db.insert(articles).values({ packId: PACK, slug: "deep-dive", title: "A", lang: "en", state: "published", publishedAt: new Date() });

    const listed = await paths();

    for (const locale of LOCALES) {
      expect(listed).toContain(`/${locale}/items/${item}`);
      expect(listed).toContain(`/${locale}/packs/salesforce/digests/2026-12-07-fr`);
      expect(listed).toContain(`/${locale}/packs/salesforce/articles/deep-dive`);
    }
    expect(new Set(listed).size).toBe(listed.length);
  });

  it("leaves out the items that are not kept, and a kept one without a sheet, which has no page", async () => {
    const hidden = [
      await addSheeted({ state: "new" }),
      await addSheeted({ state: "filtered" }),
      await addSheeted({ state: "discarded" }),
      await addItem(db, PACK, { state: "retained", decidedAt: new Date() }),
    ];
    const back = await addSheeted();
    await db.update(items).set({ state: "new" }).where(eq(items.id, back));

    const listed = await paths();

    expect(hidden).toHaveLength(4);
    expect(listed.filter((path) => path.includes("/items/"))).toEqual([]);
  });

  it("leaves out the drafts and every private page", async () => {
    await addSheeted();
    await db.insert(digests).values([
      { packId: PACK, week: "2026-12-07", lang: "fr", title: "Draft" },
      { packId: PACK, week: "2026-12-07", lang: "en", title: "Out", state: "published", publishedAt: new Date() },
    ]);
    await db.insert(articles).values({ packId: PACK, slug: "draft", title: "Draft", lang: "en" });

    const listed = await paths();

    expect(listed.filter((path) => path.includes("/digests/"))).toEqual([
      "/fr/packs/salesforce/digests/2026-12-07-en",
      "/en/packs/salesforce/digests/2026-12-07-en",
    ]);
    expect(listed.filter((path) => path.includes("/articles/"))).toEqual([]);
    expect(listed.filter((path) => /^\/[^/]+\/(app|login)(\/|$)|^\/api/.test(path))).toEqual([]);
  });

  it("leaves out an archived pack with everything in it, as the home page does", async () => {
    await addPack(db, "retired");
    await addSheeted({ packId: "retired", sourceId: "retired/feed" });
    await db.insert(digests).values({ packId: "retired", week: "2026-12-07", lang: "fr", title: "D", state: "published", publishedAt: new Date() });
    await db.insert(articles).values({ packId: "retired", slug: "old", title: "A", lang: "en", state: "published", publishedAt: new Date() });
    const before = await paths();
    expect(before.filter((path) => path.includes("/packs/retired"))).toHaveLength(18);
    expect(before.filter((path) => path.includes("/items/"))).toHaveLength(2);

    await db.update(packs).set({ archivedAt: new Date() }).where(eq(packs.id, "retired"));

    const after = await paths();
    expect(after.filter((path) => path.includes("retired") || path.includes("/items/"))).toEqual([]);
    expect(after).toContain("/fr/packs/salesforce");
  });

  it("gives each entry the alternates of its page, itself included, and the same ones in return", async () => {
    const item = await addSheeted();
    const listed = await entries();
    const byUrl = new Map(listed.map((entry) => [entry.url, entry]));

    for (const entry of listed) {
      const languages = entry.alternates?.languages ?? {};
      expect(Object.keys(languages)).toEqual([...LOCALES]);
      expect(Object.values(languages)).toContain(entry.url);
      for (const alternate of Object.values(languages)) {
        expect(byUrl.get(String(alternate))?.alternates?.languages).toEqual(languages);
      }
    }
    // What the page itself announces.
    const page = publicMetadata({ locale: "en", pathFor: (l) => publicItemPath(l, item), title: "T", description: "D", type: "article", origin: ORIGIN });
    expect(byUrl.get(`${ORIGIN}/en/items/${item}`)?.alternates?.languages).toEqual(page.alternates?.languages);
  });

  it("dates an item with its decision or the last change of its sheet, and a text with its correction", async () => {
    const decided = new Date("2026-12-08T10:00:00Z");
    const later = new Date("2026-12-20T10:00:00Z");
    const kept = await addSheeted({ decidedAt: later }, decided);
    const edited = await addSheeted({ decidedAt: decided }, later);
    const undated = await addSheeted({ decidedAt: null }, decided);
    await db.insert(digests).values({ packId: PACK, week: "2026-12-07", lang: "fr", title: "D", state: "published", publishedAt: decided, correctedAt: later });
    await db.insert(articles).values({ packId: PACK, slug: "a", title: "A", lang: "en", state: "published", publishedAt: decided });

    const dates = new Map((await entries()).map((entry) => [entry.url.slice(ORIGIN.length), entry.lastModified]));

    expect(dates.get(`/fr/items/${kept}`)).toEqual(later);
    expect(dates.get(`/fr/items/${edited}`)).toEqual(later);
    expect(dates.get(`/fr/items/${undated}`)).toEqual(decided);
    expect(dates.get("/fr/packs/salesforce/digests/2026-12-07-fr")).toEqual(later);
    expect(dates.get("/fr/packs/salesforce/articles/a")).toEqual(decided);
    expect(dates.get("/fr")).toBeUndefined();
  });

  it("still lists the shared pages when there is no pack", async () => {
    await db.update(packs).set({ archivedAt: new Date() });

    expect(await paths()).toEqual(["/fr", "/en", "/fr/method", "/en/method"]);
  });
});
