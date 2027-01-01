import { asc, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseRelangArgs, renderRelang, runRelang, type RelangPlan } from "@/collect/relang";
import type { Db } from "@/db/client";
import { items, sources, type Item } from "@/db/schema";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack, addUser } from "../helpers/inbox";

const FRENCH = "Comment les entreprises préparent leurs agents";
const ENGLISH = "How to Apply Least Privilege to a Custom Server";

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  await addPack(db, "sf", [
    { key: "en", lang: "en" },
    { key: "fr", lang: "fr" },
    { key: "manual", type: "manual", lang: "en" },
  ]);
});

afterEach(async () => {
  await closeTestDb(db);
});

const allItems = (): Promise<Item[]> => db.select().from(items).orderBy(asc(items.id));

async function langOf(id: number): Promise<string> {
  const [row] = await db.select({ lang: items.lang }).from(items).where(eq(items.id, id));
  return row.lang;
}

describe("runRelang", () => {
  it("shows what would change and writes nothing without --apply", async () => {
    const french = await addItem(db, "sf", { sourceKey: "en", title: FRENCH, excerpt: "", lang: "en" });
    const english = await addItem(db, "sf", { sourceKey: "fr", title: ENGLISH, excerpt: "", lang: "fr" });
    await addItem(db, "sf", { sourceKey: "en", title: ENGLISH, lang: "en" });
    await addItem(db, "sf", { sourceKey: "en", title: "v9.6.3", excerpt: "", lang: "en" });
    const before = await allItems();

    expect(await runRelang(db, false)).toEqual({
      examined: 4,
      undecided: 1,
      changes: [
        { id: french, sourceId: "sf/en", title: FRENCH, from: "en", to: "fr" },
        { id: english, sourceId: "sf/fr", title: ENGLISH, from: "fr", to: "en" },
      ],
    });
    expect(await allItems()).toEqual(before);
  });

  it("writes the language and nothing else, whatever the state, and finds nothing more the second time", async () => {
    for (const state of ["new", "filtered", "retained", "discarded", "expired"] as const) {
      await addItem(db, "sf", { sourceKey: "en", title: FRENCH, excerpt: "", lang: "en", state, axes: ["components"], matchedTerms: ["lwc"] });
    }
    const kept = await addItem(db, "sf", { sourceKey: "fr", title: ENGLISH, excerpt: "", lang: "fr" });
    const before = await allItems();

    expect((await runRelang(db, true)).changes).toHaveLength(6);

    expect(await allItems()).toEqual(before.map((row) => ({ ...row, lang: row.id === kept ? "en" : "fr" })));
    expect((await runRelang(db, true)).changes).toEqual([]);
  });

  it("leaves alone the items added by hand, even once the account of the member is gone", async () => {
    const alice = await addUser(db, "alice");
    await addItem(db, "sf", { sourceKey: "manual", title: FRENCH, excerpt: "", lang: "en", addedBy: alice });
    await addItem(db, "sf", { sourceKey: "manual", title: FRENCH, excerpt: "", lang: "en", addedBy: null });

    expect(await runRelang(db, true)).toEqual({ examined: 0, undecided: 0, changes: [] });
  });

  it("gives an item in doubt the language of its source, as the collector does", async () => {
    await db.update(sources).set({ lang: "fr" }).where(eq(sources.id, "sf/en"));
    const id = await addItem(db, "sf", { sourceKey: "en", title: "Agentforce Coworker", excerpt: "Agentforce", lang: "en" });

    await runRelang(db, true);

    expect(await langOf(id)).toBe("fr");
  });

  it("keeps the language of an item in doubt whose excerpt was deleted: it may have told it", async () => {
    const id = await addItem(db, "sf", { sourceKey: "en", title: "Agentforce Coworker", excerpt: "", lang: "fr", state: "expired" });

    await runRelang(db, true);

    expect(await langOf(id)).toBe("fr");
  });
});

describe("renderRelang", () => {
  const change = (id: number, from: "fr" | "en", title = `Title ${id}`) =>
    ({ id, sourceId: "sf/a", title, from, to: from === "fr" ? "en" : "fr" }) as const;

  it("lists the changes by direction, then how to write them", () => {
    const plan: RelangPlan = { examined: 12, undecided: 3, changes: [change(1, "en", "Un titre"), change(2, "en")] };

    expect(renderRelang(plan, "dry-run").split("\n")).toEqual([
      "en → fr (2)",
      "source  title",
      "sf/a    Un titre",
      "sf/a    Title 2",
      "",
      "fr → en (0)",
      "  none",
      "",
      "12 items examined, 2 would change language, 3 whose text does not tell",
      "Nothing was written. To write these changes, run: npm run items:relang -- --apply",
    ]);
  });

  it("says what was written, and counts the changes beyond the first fifty", () => {
    const plan: RelangPlan = { examined: 1, undecided: 0, changes: Array.from({ length: 52 }, (_, index) => change(index, "fr")) };
    const lines = renderRelang(plan, "applied").split("\n");

    expect(lines).toContain("… and 2 more");
    expect(lines.at(-1)).toBe("1 item examined, 52 changed language, 0 whose text does not tell");
  });
});

describe("parseRelangArgs", () => {
  it("accepts --apply and nothing else", () => {
    expect(parseRelangArgs([])).toEqual({ ok: true, apply: false });
    expect(parseRelangArgs(["--apply"])).toEqual({ ok: true, apply: true });
    expect(parseRelangArgs(["sf"])).toEqual({ ok: false, message: 'Unexpected argument "sf"' });
  });
});
