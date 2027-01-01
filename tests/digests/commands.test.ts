import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SessionUser } from "@/auth/session";
import type { Db } from "@/db/client";
import { digestItems, digests, items, itemSheets, packs, type NewItem } from "@/db/schema";
import { saveDigestCommand, type StartDigestDeps, startDigestCommand } from "@/digests/commands";
import { DIGEST_BODY_MAX_LENGTH } from "@/digests/fields";
import { getDigest, getPublishedDigest, listPackDigests, listPublishedDigests } from "@/digests/queries";
import { makePack } from "../helpers/packs";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack, addUser } from "../helpers/inbox";

const PACK = "salesforce";
const ALICE: SessionUser = { id: "alice", email: "alice@example.com", name: "Alice", handle: "alice" };
/** Wednesday 9 December 2026, 10:00 in Paris: the week of Monday 7 December. */
const NOW = new Date("2026-12-09T09:00:00Z");

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  await addPack(db, PACK);
  await addPack(db, "other");
  // Three axes, in this order in the pack file.
  const config = makePack(PACK, []).config;
  await db
    .update(packs)
    .set({
      config: {
        ...config,
        name: { fr: "Salesforce", en: "Salesforce" },
        axes: [
          { ...config.axes[0], id: "platform", name: { fr: "Plateforme", en: "Platform" } },
          { ...config.axes[0], id: "ai", name: { fr: "IA", en: "AI" } },
          { ...config.axes[0], id: "market", name: { fr: "Marché", en: "Market" } },
        ],
      },
    })
    .where(eq(packs.id, PACK));
  await addUser(db, "alice");
});

afterEach(async () => {
  await closeTestDb(db);
});

/** Inserts a retained item with a sheet on `axis`, kept at `decidedAt`; returns its id. */
async function addKept(decidedAt: Date, axis: string, item: Partial<NewItem> = {}): Promise<number> {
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
    axis,
    authorId: "alice",
  });
  return id;
}

function startDeps(user: SessionUser | null = ALICE, now: Date = NOW): StartDigestDeps {
  return {
    db,
    getUser: async () => user,
    draftTexts: async (lang, packName, week) => ({
      title: lang === "fr" ? `${packName} : semaine du ${week}` : `${packName}: week of ${week}`,
      empty: lang === "fr" ? "Rien cette semaine." : "Nothing this week.",
    }),
    origin: "https://vigie.example.org",
    now: () => now,
  };
}

const saveDeps = (user: SessionUser | null = ALICE, now: Date = NOW) => ({ db, getUser: async () => user, now: () => now });

async function start(lang = "en", now: Date = NOW): Promise<number> {
  const result = await startDigestCommand(startDeps(ALICE, now), { pack: PACK, lang });
  if (result.status !== "done") {
    throw new Error(`not started: ${result.status}`);
  }
  return result.digestId;
}

const fields = (overrides: Record<string, unknown> = {}) => ({
  title: "Salesforce: week of 7 December",
  body: "## Platform\n\nThe week in short.",
  lang: "en",
  items: [] as string[],
  ...overrides,
});

describe("startDigestCommand", () => {
  it("refuses a caller without a session before reading anything", async () => {
    expect(await startDigestCommand(startDeps(null), { pack: PACK, lang: "en" })).toEqual({ status: "forbidden" });
  });

  it("refuses an unknown pack and an unknown language", async () => {
    expect(await startDigestCommand(startDeps(), { pack: "nope", lang: "en" })).toEqual({ status: "invalid" });
    expect(await startDigestCommand(startDeps(), { pack: PACK, lang: "de" })).toEqual({ status: "invalid" });
    expect(await startDigestCommand(startDeps(), { pack: "../x", lang: "en" })).toEqual({ status: "invalid" });
  });

  it("prefills the draft with the items kept this week in Paris time, grouped by axis", async () => {
    // Monday 7 December 00:30 in Paris is Sunday 6 December 23:30 in UTC: this week.
    const mondayStart = await addKept(new Date("2026-12-06T23:30:00Z"), "ai");
    // Sunday 13 December 23:30 in Paris, the last minutes of the week.
    const sundayEnd = await addKept(new Date("2026-12-13T22:30:00Z"), "platform");
    const middle = await addKept(new Date("2026-12-08T10:00:00Z"), "ai");
    // Sunday 6 December 23:30 in Paris, the week before; and Monday 14 December 00:30 in Paris, the week after.
    await addKept(new Date("2026-12-06T22:30:00Z"), "ai");
    await addKept(new Date("2026-12-13T23:30:00Z"), "ai");
    // Kept this week but since put back in the inbox, discarded, or in another pack.
    await addKept(new Date("2026-12-08T11:00:00Z"), "ai", { state: "new" });
    await addItem(db, PACK, { state: "discarded", decidedAt: new Date("2026-12-08T11:00:00Z") });
    await addKept(new Date("2026-12-08T11:00:00Z"), "components", { packId: "other", sourceId: "other/feed" });

    const result = await startDigestCommand(startDeps(), { pack: PACK, lang: "en" });
    expect(result).toMatchObject({ status: "done", created: true });
    const digest = await getDigest(db, (result as { digestId: number }).digestId);

    expect(digest).toMatchObject({ week: "2026-12-07", lang: "en", state: "draft", title: "Salesforce: week of 2026-12-07" });
    expect(digest?.items.map((item) => item.id)).toEqual([sundayEnd, mondayStart, middle]);
    expect(digest?.body).toBe(
      [
        "## Platform",
        "",
        `- [${await titleOf(sundayEnd)}](https://vigie.example.org/en/items/${sundayEnd}): Summary of ${sundayEnd}.`,
        "",
        "## AI",
        "",
        `- [${await titleOf(mondayStart)}](https://vigie.example.org/en/items/${mondayStart}): Summary of ${mondayStart}.`,
        `- [${await titleOf(middle)}](https://vigie.example.org/en/items/${middle}): Summary of ${middle}.`,
        "",
      ].join("\n"),
    );
  });

  it("writes the axis names and the item links in the digest's language", async () => {
    const id = await addKept(new Date("2026-12-08T10:00:00Z"), "market");

    const digest = await getDigest(db, await start("fr"));

    expect(digest?.body).toContain("## Marché");
    expect(digest?.body).toContain(`(https://vigie.example.org/fr/items/${id})`);
    expect(digest?.title).toBe("Salesforce : semaine du 2026-12-07");
  });

  it("says so when nothing was kept this week", async () => {
    expect((await getDigest(db, await start()))?.body).toBe("Nothing this week.\n");
  });

  it("opens the existing digest of the week in that language instead of making another", async () => {
    const first = await start("en");

    expect(await startDigestCommand(startDeps(), { pack: PACK, lang: "en" })).toEqual({
      status: "done",
      digestId: first,
      created: false,
    });
    const french = await start("fr");
    expect(french).not.toBe(first);
    // A week later, a new digest starts.
    expect(await start("en", new Date("2026-12-14T09:00:00Z"))).not.toBe(first);
    expect((await listPackDigests(db, PACK)).map((digest) => [digest.week, digest.lang])).toEqual([
      ["2026-12-14", "en"],
      ["2026-12-07", "en"],
      ["2026-12-07", "fr"],
    ]);
  });
});

async function titleOf(id: number): Promise<string> {
  const [row] = await db.select({ title: items.title }).from(items).where(eq(items.id, id));
  return row.title;
}

describe("the database", () => {
  it("holds one digest per pack, week and language", async () => {
    await db.insert(digests).values({ packId: PACK, week: "2026-12-07", lang: "en", title: "A" });

    await expect(db.insert(digests).values({ packId: PACK, week: "2026-12-07", lang: "en", title: "B" })).rejects.toThrow();
    await db.insert(digests).values({ packId: PACK, week: "2026-12-07", lang: "fr", title: "C" });
    await db.insert(digests).values({ packId: "other", week: "2026-12-07", lang: "en", title: "D" });
  });

  it("refuses a week that does not start on Monday, a body over the limit and a published digest without a date", async () => {
    await expect(db.insert(digests).values({ packId: PACK, week: "2026-12-08", lang: "en", title: "A" })).rejects.toThrow();
    await expect(
      db.insert(digests).values({ packId: PACK, week: "2026-12-07", lang: "en", title: "A", body: "x".repeat(DIGEST_BODY_MAX_LENGTH + 1) }),
    ).rejects.toThrow();
    await expect(
      db.insert(digests).values({ packId: PACK, week: "2026-12-07", lang: "en", title: "A", state: "published" }),
    ).rejects.toThrow();
  });

  it("drops the cited items of a deleted digest", async () => {
    await addKept(new Date("2026-12-08T10:00:00Z"), "ai");
    const id = await start();
    await db.delete(digests).where(eq(digests.id, id));

    expect(await db.select().from(digestItems)).toEqual([]);
  });
});

describe("saveDigestCommand", () => {
  it("refuses a caller without a session and a malformed id", async () => {
    const id = await start();

    expect(await saveDigestCommand(saveDeps(null), { digest: String(id), publish: false, fields: fields() })).toEqual({
      status: "forbidden",
    });
    expect(await saveDigestCommand(saveDeps(), { digest: "abc", publish: false, fields: fields() })).toEqual({ status: "invalid" });
    expect(await saveDigestCommand(saveDeps(), { digest: "999999", publish: false, fields: fields() })).toEqual({ status: "missing" });
  });

  it("saves a draft, which stays private", async () => {
    const id = await start();

    expect(await saveDigestCommand(saveDeps(), { digest: String(id), publish: false, fields: fields() })).toEqual({
      status: "done",
      digestId: id,
      outcome: "saved",
      version: expect.any(String),
    });
    expect(await getDigest(db, id)).toMatchObject({ state: "draft", publishedAt: null, body: "## Platform\n\nThe week in short." });
    expect(await getPublishedDigest(db, PACK, "2026-12-07", "en")).toBeNull();
    expect(await listPublishedDigests(db, PACK, 1)).toEqual({ digests: [], total: 0 });
  });

  it("publishes a draft, dated, without a correction", async () => {
    const id = await start();

    const result = await saveDigestCommand(saveDeps(), { digest: String(id), publish: true, fields: fields() });

    expect(result).toEqual({ status: "done", digestId: id, outcome: "published", version: expect.any(String) });
    expect(await getDigest(db, id)).toMatchObject({ state: "published", publishedAt: NOW, correctedAt: null });
    const listed = await listPublishedDigests(db, PACK, 1);
    expect(listed.total).toBe(1);
    expect(listed.digests[0]).toEqual({
      week: "2026-12-07",
      lang: "en",
      title: "Salesforce: week of 7 December",
      publishedAt: NOW,
      correctedAt: null,
    });
  });

  it("dates a correction of a published digest, and leaves the publication date alone", async () => {
    const id = await start();
    await saveDigestCommand(saveDeps(), { digest: String(id), publish: true, fields: fields() });
    const later = new Date("2026-12-10T08:00:00Z");

    const result = await saveDigestCommand(saveDeps(ALICE, later), {
      digest: String(id),
      publish: false,
      fields: fields({ body: "## Platform\n\nThe week in short, corrected." }),
    });

    expect(result).toEqual({ status: "done", digestId: id, outcome: "corrected", version: expect.any(String) });
    expect(await getPublishedDigest(db, PACK, "2026-12-07", "en")).toMatchObject({
      publishedAt: NOW,
      correctedAt: later,
      body: "## Platform\n\nThe week in short, corrected.",
    });
  });

  it("writes nothing, and dates no correction, when nothing changed", async () => {
    const id = await start();
    await saveDigestCommand(saveDeps(), { digest: String(id), publish: true, fields: fields() });

    expect(
      await saveDigestCommand(saveDeps(ALICE, new Date("2026-12-11T08:00:00Z")), { digest: String(id), publish: true, fields: fields() }),
    ).toEqual({ status: "unchanged", digestId: id, version: expect.any(String) });
    expect((await getDigest(db, id))?.correctedAt).toBeNull();
  });

  it("needs a title, and a body to publish, and keeps within the limits", async () => {
    const id = await start();
    const save = (publish: boolean, overrides: Record<string, unknown>) =>
      saveDigestCommand(saveDeps(), { digest: String(id), publish, fields: fields(overrides) });

    expect(await save(false, { title: "  " })).toEqual({ status: "invalid", errors: { title: "required" } });
    expect(await save(false, { title: "x".repeat(201) })).toEqual({ status: "invalid", errors: { title: "too_long" } });
    expect(await save(true, { body: " \r\n " })).toEqual({ status: "invalid", errors: { body: "required" } });
    expect(await save(false, { body: "x".repeat(DIGEST_BODY_MAX_LENGTH + 1) })).toEqual({ status: "invalid", errors: { body: "too_long" } });
    expect(await save(false, { lang: "de" })).toEqual({ status: "invalid", errors: { lang: "invalid" } });
    // A draft may be saved without a body.
    expect(await save(false, { body: "" })).toMatchObject({ status: "done" });
  });

  it("stores the body with plain line breaks", async () => {
    const id = await start();
    await saveDigestCommand(saveDeps(), { digest: String(id), publish: false, fields: fields({ body: "One\r\nTwo\r\n" }) });

    expect((await getDigest(db, id))?.body).toBe("One\nTwo");
  });

  it("reorders and removes cited items, and refuses an item the digest does not cite", async () => {
    const a = await addKept(new Date("2026-12-08T10:00:00Z"), "platform");
    const b = await addKept(new Date("2026-12-08T11:00:00Z"), "ai");
    const c = await addKept(new Date("2026-12-08T12:00:00Z"), "ai");
    const outsider = await addKept(new Date("2026-11-08T12:00:00Z"), "ai");
    const id = await start();
    expect((await getDigest(db, id))?.items.map((item) => item.id)).toEqual([a, b, c]);

    await saveDigestCommand(saveDeps(), { digest: String(id), publish: false, fields: fields({ items: [String(c), String(a)] }) });
    expect((await getDigest(db, id))?.items.map((item) => item.id)).toEqual([c, a]);

    expect(
      await saveDigestCommand(saveDeps(), {
        digest: String(id),
        publish: false,
        fields: fields({ items: [String(c), String(outsider)] }),
      }),
    ).toEqual({ status: "invalid", errors: { items: "invalid" } });
    expect(
      await saveDigestCommand(saveDeps(), { digest: String(id), publish: false, fields: fields({ items: ["x"] }) }),
    ).toEqual({ status: "invalid", errors: { items: "invalid" } });
    expect((await getDigest(db, id))?.items.map((item) => item.id)).toEqual([c, a]);
  });

  it("refuses a language the week already has a digest in", async () => {
    const english = await start("en");
    await start("fr");

    expect(
      await saveDigestCommand(saveDeps(), { digest: String(english), publish: false, fields: fields({ lang: "fr" }) }),
    ).toEqual({ status: "invalid", errors: { lang: "taken" } });
  });
});

describe("the public queries", () => {
  it("list published digests only, the latest week first, without the author", async () => {
    const draft = await start("fr");
    const first = await start("en");
    await saveDigestCommand(saveDeps(), { digest: String(first), publish: true, fields: fields() });
    const next = await start("en", new Date("2026-12-15T09:00:00Z"));
    await saveDigestCommand(saveDeps(), {
      digest: String(next),
      publish: true,
      fields: fields({ title: "Next week" }),
    });

    const { digests: listed, total } = await listPublishedDigests(db, PACK, 1);

    expect(total).toBe(2);
    expect(listed.map((digest) => digest.title)).toEqual(["Next week", "Salesforce: week of 7 December"]);
    expect(Object.keys(listed[0]).sort()).toEqual(["correctedAt", "lang", "publishedAt", "title", "week"]);
    expect(await getPublishedDigest(db, PACK, "2026-12-07", "fr")).toBeNull();
    expect(draft).toBeGreaterThan(0);
  });

  it("show the cited items still retained, in order, with no author and no excerpt", async () => {
    const a = await addKept(new Date("2026-12-08T10:00:00Z"), "platform");
    const b = await addKept(new Date("2026-12-08T11:00:00Z"), "ai");
    const id = await start();
    await saveDigestCommand(saveDeps(), { digest: String(id), publish: true, fields: fields({ items: [String(b), String(a)] }) });
    // Put back in the inbox after the digest was published: no longer public.
    await db.update(items).set({ state: "new" }).where(eq(items.id, a));

    const digest = await getPublishedDigest(db, PACK, "2026-12-07", "en");

    expect(digest?.items.map((item) => item.id)).toEqual([b]);
    expect(Object.keys(digest?.items[0] ?? {}).sort()).toEqual(["axis", "id", "summary", "summaryLang", "title"]);
    expect(Object.keys(digest ?? {})).not.toContain("authorId");
    expect(JSON.stringify(digest)).not.toContain("An excerpt");
    // The edit page still lists it, marked as no longer retained.
    expect((await getDigest(db, id))?.items.find((item) => item.id === a)?.retained).toBe(false);
  });
});
