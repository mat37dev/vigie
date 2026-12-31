import { asc, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  applyRefilter,
  parseRefilterArgs,
  planRefilter,
  REFILTER_MAX_ROWS,
  renderRefilter,
  runRefilter,
  type RefilterChange,
  type RefilterPlan,
} from "@/collect/refilter";
import { syncPacks } from "@/collect/sync";
import type { Db } from "@/db/client";
import { items, sources, type Item, type NewItem } from "@/db/schema";
import type { Pack } from "@/packs/schema";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addUser } from "../helpers/inbox";
import { makePack, makeSource } from "../helpers/packs";

const T1 = new Date("2026-12-01T10:00:00Z");
const COLLECTED = new Date("2026-11-20T08:30:00Z");

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
});

afterEach(async () => {
  await closeTestDb(db);
});

/** The pack `sf`: terms `lwc` and `apex`; axes `components` and `data`. */
function sfPack(sourceList = [makeSource("a"), makeSource("b")], terms = ["lwc", "apex"]): Pack {
  const pack = makePack("sf", sourceList, terms);
  pack.config.axes.push({
    id: "data",
    name: { fr: "Données", en: "Data" },
    keywords: { fr: ["donnée"], en: ["data"] },
    queries: [],
  });
  return pack;
}

async function seed(pack: Pack): Promise<void> {
  await syncPacks(db, [pack], T1);
}

function put(overrides: Partial<NewItem> & { sourceKey?: string } = {}): Promise<number> {
  return addItem(db, "sf", { collectedAt: COLLECTED, alsoSeenIn: ["sf/other"], ...overrides });
}

async function allItems(): Promise<Item[]> {
  return db.select().from(items).orderBy(asc(items.id));
}

async function itemRow(id: number): Promise<Item> {
  const [row] = await db.select().from(items).where(eq(items.id, id));
  return row;
}

describe("planRefilter", () => {
  it("finds a filtered item that now passes, with its axes", async () => {
    const pack = sfPack();
    await seed(pack);
    const id = await put({ sourceKey: "a", state: "filtered", title: "Apex trigger and data model", excerpt: "", axes: [] });

    const plan = await planRefilter(db, pack);

    expect(plan.packId).toBe("sf");
    expect(plan.examined).toBe(1);
    expect(plan.becomeNew).toEqual([
      { id, sourceId: "sf/a", title: "Apex trigger and data model", from: "filtered", to: "new", axesBefore: [], axesAfter: ["data"], terms: ["apex"] },
    ]);
    expect(plan.setAside).toEqual([]);
    expect(plan.axesChanged).toEqual([]);
  });

  it("finds a new item that no longer passes and stores the axes the collector would store", async () => {
    const pack = sfPack([makeSource("a")], ["lwc"]);
    await seed(pack);
    const id = await put({ sourceKey: "a", state: "new", title: "Apex and a component", excerpt: "", axes: ["components"] });

    const plan = await planRefilter(db, pack);

    // A filtered item keeps the axes found in its text, as the collector stores it.
    expect(plan.setAside).toEqual([
      { id, sourceId: "sf/a", title: "Apex and a component", from: "new", to: "filtered", axesBefore: ["components"], axesAfter: ["components"], terms: [] },
    ]);
    expect(plan.becomeNew).toEqual([]);
    expect(plan.axesChanged).toEqual([]);
  });

  it("finds an item whose state is unchanged and whose axes differ", async () => {
    const pack = sfPack();
    await seed(pack);
    const id = await put({ sourceKey: "a", state: "new", title: "LWC and data", excerpt: "", axes: ["components"] });

    const plan = await planRefilter(db, pack);

    expect(plan.axesChanged).toEqual([
      { id, sourceId: "sf/a", title: "LWC and data", from: "new", to: "new", axesBefore: ["components"], axesAfter: ["data"], terms: ["lwc"] },
    ]);
    expect(plan.becomeNew).toEqual([]);
    expect(plan.setAside).toEqual([]);
  });

  it("compares axes as sets and leaves an item that would not change out of the lists", async () => {
    const pack = sfPack();
    await seed(pack);
    // matchItem gives the axes in pack order (components, data); the stored order does not matter.
    await put({ sourceKey: "a", state: "new", title: "LWC component and data", excerpt: "", axes: ["data", "components"] });
    await put({ sourceKey: "a", state: "filtered", title: "Gardening news", excerpt: "", axes: [] });

    const plan = await planRefilter(db, pack);

    expect(plan.examined).toBe(2);
    expect([...plan.becomeNew, ...plan.setAside, ...plan.axesChanged]).toEqual([]);
  });

  it("never examines an item a member decided on", async () => {
    const pack = sfPack();
    await seed(pack);
    await put({ sourceKey: "a", state: "retained", title: "Gardening news", axes: ["data"] });
    await put({ sourceKey: "a", state: "discarded", title: "LWC news", axes: ["data"] });

    const plan = await planRefilter(db, pack);

    expect(plan.examined).toBe(0);
    expect([...plan.becomeNew, ...plan.setAside, ...plan.axesChanged]).toEqual([]);
  });

  it("never examines an item added by hand", async () => {
    const pack = sfPack();
    await seed(pack);
    await addUser(db, "alice");
    await db.insert(sources).values({
      id: "sf/manual",
      packId: "sf",
      key: "manual",
      name: "Manual",
      url: "",
      type: "manual",
      lang: "fr",
      category: "search",
      method: "pull",
      owner: "",
      filter: "all",
    });
    // On the manual source, with the member who added it, or whose account is gone.
    await put({ sourceKey: "manual", state: "new", title: "Gardening news", axes: ["data"], addedBy: "alice" });
    await put({ sourceKey: "manual", state: "new", title: "Gardening news", axes: ["data"] });
    // On a feed source, but with an author.
    await put({ sourceKey: "a", state: "new", title: "Gardening news", axes: ["data"], addedBy: "alice" });

    const plan = await planRefilter(db, pack);

    expect(plan.examined).toBe(0);
    expect([...plan.becomeNew, ...plan.setAside, ...plan.axesChanged]).toEqual([]);
  });

  it("only looks at the items of the given pack", async () => {
    const pack = sfPack();
    await seed(pack);
    const other = makePack("web", [makeSource("a")]);
    await syncPacks(db, [other], T1);
    await addItem(db, "web", { sourceKey: "a", state: "filtered", title: "LWC news", excerpt: "" });
    await put({ sourceKey: "a", state: "filtered", title: "LWC news", excerpt: "" });

    const plan = await planRefilter(db, pack);

    expect(plan.examined).toBe(1);
    expect(plan.becomeNew).toHaveLength(1);
  });

  it("lets a source with filter all always pass", async () => {
    const pack = sfPack([makeSource("a", { filter: "all" }), makeSource("b")]);
    await seed(pack);
    const onAll = await put({ sourceKey: "a", state: "filtered", title: "Gardening news", excerpt: "" });
    await put({ sourceKey: "b", state: "filtered", title: "Gardening news", excerpt: "" });

    const plan = await planRefilter(db, pack);

    expect(plan.becomeNew.map((change) => change.id)).toEqual([onAll]);
  });

  it("uses the filter mode of the pack files rather than the one stored", async () => {
    // The database was synced with filter `terms`; the files now say `all`, and no sync happened in between.
    await seed(sfPack([makeSource("a")]));
    const id = await put({ sourceKey: "a", state: "filtered", title: "Gardening news", excerpt: "" });

    const plan = await planRefilter(db, sfPack([makeSource("a", { filter: "all" })]));

    expect(plan.becomeNew.map((change) => change.id)).toEqual([id]);
  });

  it("uses the mode stored in its row for a source that is no longer in the pack files", async () => {
    await seed(sfPack([makeSource("a"), makeSource("gone", { filter: "all" }), makeSource("gone-terms")]));
    const passing = await put({ sourceKey: "gone", state: "filtered", title: "Gardening news", excerpt: "" });
    await put({ sourceKey: "gone-terms", state: "filtered", title: "Gardening news", excerpt: "" });

    const plan = await planRefilter(db, sfPack([makeSource("a")]));

    expect(plan.examined).toBe(2);
    expect(plan.becomeNew.map((change) => change.id)).toEqual([passing]);
  });

  it("sets aside the new items that the exclusions of the pack or of their source reject", async () => {
    const pack = sfPack([makeSource("a", { filter: "all", exclude: ["nightly"] }), makeSource("b")]);
    pack.config.exclude = ["shares"];
    await seed(pack);
    const byPack = await put({ sourceKey: "b", state: "new", title: "LWC shares", excerpt: "" });
    const bySource = await put({ sourceKey: "a", state: "new", title: "LWC nightly", excerpt: "" });
    // The exclusion of a source does not reach the items of another one.
    await put({ sourceKey: "b", state: "new", title: "LWC nightly", excerpt: "" });
    await put({ sourceKey: "a", state: "new", title: "Gardening news", excerpt: "" });

    const plan = await planRefilter(db, pack);

    expect(plan.setAside.map((change) => change.id)).toEqual([byPack, bySource]);
    expect(plan.becomeNew).toEqual([]);
  });

  it("keeps an excluded item filtered, and brings it back once the exclusion is gone", async () => {
    const excluding = sfPack([makeSource("a", { filter: "all", exclude: ["nightly"] })]);
    await seed(excluding);
    const id = await put({ sourceKey: "a", state: "filtered", title: "LWC nightly", excerpt: "" });

    expect((await planRefilter(db, excluding)).becomeNew).toEqual([]);
    const plan = await planRefilter(db, sfPack([makeSource("a", { filter: "all" })]));
    expect(plan.becomeNew.map((change) => change.id)).toEqual([id]);
  });

  it("applies only the exclusions of the pack to a source that is no longer in the pack files", async () => {
    await seed(sfPack([makeSource("a"), makeSource("gone", { filter: "all", exclude: ["nightly"] })]));
    const byPack = await put({ sourceKey: "gone", state: "new", title: "LWC shares", excerpt: "" });
    await put({ sourceKey: "gone", state: "new", title: "LWC nightly", excerpt: "" });
    const pack = sfPack([makeSource("a")]);
    pack.config.exclude = ["shares"];

    expect((await planRefilter(db, pack)).setAside.map((change) => change.id)).toEqual([byPack]);
  });

  it("lists the changes in the order of the items", async () => {
    const pack = sfPack();
    await seed(pack);
    const first = await put({ sourceKey: "a", state: "filtered", title: "LWC one", excerpt: "" });
    const second = await put({ sourceKey: "b", state: "filtered", title: "LWC two", excerpt: "" });

    const plan = await planRefilter(db, pack);

    expect(plan.becomeNew.map((change) => change.id)).toEqual([first, second]);
  });

  it("returns an empty plan for a pack with no items", async () => {
    const pack = sfPack();
    await seed(pack);

    expect(await planRefilter(db, pack)).toEqual({ packId: "sf", examined: 0, becomeNew: [], setAside: [], axesChanged: [], termsChanged: [] });
  });
});

describe("applyRefilter", () => {
  async function seedMixed(): Promise<Pack> {
    const pack = sfPack([makeSource("a"), makeSource("b")], ["lwc"]);
    await seed(pack);
    await addUser(db, "alice");
    await put({ sourceKey: "a", state: "filtered", title: "LWC component and data", excerpt: "", axes: [] });
    await put({ sourceKey: "b", state: "new", title: "Apex news", excerpt: "", axes: ["components"] });
    await put({ sourceKey: "a", state: "new", title: "LWC and data", excerpt: "", axes: ["components"] });
    await put({ sourceKey: "a", state: "new", title: "LWC steady", excerpt: "", axes: [] });
    await put({ sourceKey: "a", state: "retained", title: "Gardening news", axes: ["data"] });
    await put({ sourceKey: "a", state: "discarded", title: "LWC news", axes: [] });
    await put({ sourceKey: "a", state: "new", title: "Gardening news", axes: ["data"], addedBy: "alice" });
    return pack;
  }

  it("writes nothing in a dry run", async () => {
    const pack = await seedMixed();
    const before = await allItems();

    const plan = await runRefilter(db, pack, false);

    expect(plan.becomeNew.length + plan.setAside.length + plan.axesChanged.length).toBe(3);
    expect(await allItems()).toEqual(before);
  });

  it("writes exactly the planned changes and nothing else", async () => {
    const pack = await seedMixed();
    const before = await allItems();
    const plan = await runRefilter(db, pack, true);

    const after = await allItems();
    expect(after).toHaveLength(before.length);
    const expected = new Map<number, Partial<Item>>();
    for (const change of [...plan.becomeNew, ...plan.setAside, ...plan.axesChanged, ...plan.termsChanged]) {
      expected.set(change.id, { state: change.to, axes: change.axesAfter, matchedTerms: change.terms });
    }
    // The three changes a member can see, and the steady item, whose terms had never been recorded.
    expect(expected.size).toBe(4);
    for (const [index, row] of after.entries()) {
      // Every column but the state, the axes and the terms found is as it was, among them collected_at, source_id and also_seen_in.
      // Only the item let into the inbox says when it entered it.
      const entered = plan.becomeNew.some((change) => change.id === row.id);
      expect(row).toEqual({ ...before[index], ...expected.get(row.id), inboxSince: entered ? expect.any(Date) : null });
    }
    expect(after.find((row) => row.id === plan.becomeNew[0].id)).toMatchObject({
      state: "new",
      axes: ["components", "data"],
      collectedAt: COLLECTED,
      alsoSeenIn: ["sf/other"],
    });
    expect(after.find((row) => row.id === plan.setAside[0].id)).toMatchObject({ state: "filtered", axes: [] });
  });

  it("finds nothing to change when applied a second time", async () => {
    const pack = await seedMixed();
    await runRefilter(db, pack, true);

    const second = await runRefilter(db, pack, true);

    expect(second.becomeNew).toEqual([]);
    expect(second.setAside).toEqual([]);
    expect(second.axesChanged).toEqual([]);
    expect(second.termsChanged).toEqual([]);
    expect(second.examined).toBeGreaterThan(0);
  });

  it("records the terms of the items not sorted yet, and leaves the sorted ones without", async () => {
    const pack = sfPack();
    await seed(pack);
    const both = await put({ sourceKey: "a", state: "new", title: "LWC and Apex", excerpt: "", axes: [] });
    const outdated = await put({ sourceKey: "a", state: "new", title: "Apex", excerpt: "", axes: [], matchedTerms: ["old term"] });
    const none = await put({ sourceKey: "a", state: "filtered", title: "Gardening", excerpt: "", axes: [] });
    const upToDate = await put({ sourceKey: "a", state: "new", title: "LWC", excerpt: "", axes: [], matchedTerms: ["lwc"] });
    const kept = await put({ sourceKey: "a", state: "retained", title: "LWC", excerpt: "" });
    const discarded = await put({ sourceKey: "a", state: "discarded", title: "LWC", excerpt: "" });

    const plan = await runRefilter(db, pack, true);

    expect(plan.termsChanged.map((entry) => entry.id)).toEqual([both, outdated, none]);
    const terms = async (id: number) => (await itemRow(id)).matchedTerms;
    expect(await terms(both)).toEqual(["lwc", "apex"]);
    expect(await terms(outdated)).toEqual(["apex"]);
    expect(await terms(none)).toEqual([]);
    expect(await terms(upToDate)).toEqual(["lwc"]);
    expect(await terms(kept)).toBeNull();
    expect(await terms(discarded)).toBeNull();
  });

  it("never undoes the decision of a member on an item that is now excluded", async () => {
    const pack = sfPack([makeSource("a", { filter: "all", exclude: ["nightly"] })]);
    pack.config.exclude = ["shares"];
    await seed(pack);
    await addUser(db, "alice");
    const decided = { sourceKey: "a", decidedBy: "alice", decidedAt: T1, axes: ["data"] };
    await put({ ...decided, state: "retained", title: "LWC shares" });
    await put({ ...decided, state: "retained", title: "LWC nightly" });
    await put({ ...decided, state: "discarded", title: "LWC shares again" });
    await put({ ...decided, state: "discarded", title: "LWC steady" });
    await put({ sourceKey: "a", state: "new", title: "LWC shares by hand", axes: ["data"], addedBy: "alice" });
    const before = await allItems();
    const id = await put({ sourceKey: "a", state: "new", title: "LWC shares, unsorted", excerpt: "" });

    const plan = await runRefilter(db, pack, true);

    expect(plan.examined).toBe(1);
    expect((await itemRow(id)).state).toBe("filtered");
    expect((await allItems()).filter((row) => row.id !== id)).toEqual(before);
  });

  it("does not touch an item a member decided on between the plan and the write", async () => {
    const pack = sfPack([makeSource("a")], ["lwc"]);
    await seed(pack);
    const id = await put({ sourceKey: "a", state: "new", title: "Apex news", excerpt: "", axes: [] });
    const plan = await planRefilter(db, pack);
    expect(plan.setAside).toHaveLength(1);
    await db.update(items).set({ state: "retained" }).where(eq(items.id, id));

    await applyRefilter(db, plan);

    expect((await itemRow(id)).state).toBe("retained");
  });
});

function change(overrides: Partial<RefilterChange> = {}): RefilterChange {
  return { id: 1, sourceId: "sf/a", title: "A title", from: "filtered", to: "new", axesBefore: [], axesAfter: [], terms: [], ...overrides };
}

function planOf(overrides: Partial<RefilterPlan> = {}): RefilterPlan {
  return { packId: "sf", examined: 0, becomeNew: [], setAside: [], axesChanged: [], termsChanged: [], ...overrides };
}

describe("renderRefilter", () => {
  it("prints the three sections and the summary of a dry run, with how to apply", () => {
    const plan = planOf({
      examined: 12,
      becomeNew: [change({ id: 1, sourceId: "sf/a", title: "Apex trigger", axesAfter: ["data"] })],
      setAside: [change({ id: 2, sourceId: "sf/blog", title: "Gardening", from: "new", to: "filtered" })],
      axesChanged: [
        change({ id: 3, sourceId: "sf/a", title: "LWC", from: "new", axesBefore: ["components"], axesAfter: ["components", "data"] }),
        change({ id: 4, sourceId: "sf/a", title: "Apex", from: "new", axesBefore: ["data"], axesAfter: [] }),
      ],
    });

    expect(renderRefilter(plan, "dry-run").split("\n")).toEqual([
      "filtered → new (1)",
      "source  title",
      "sf/a    Apex trigger",
      "",
      "new → filtered (1)",
      "source   title",
      "sf/blog  Gardening",
      "",
      "axes changed (2)",
      "source  title  axes",
      "sf/a    LWC    components → components, data",
      "sf/a    Apex   data → -",
      "",
      "sf: 12 items examined, 1 would become new, 1 would be set aside, 2 would change axes, 0 would have only their recorded terms updated",
      "Nothing was written. To write these changes, run: npm run packs:refilter -- sf --apply",
    ]);
  });

  it("uses the past tense when applied and has no last line", () => {
    const plan = planOf({ examined: 5, becomeNew: [change()], axesChanged: [change({ id: 2, axesAfter: ["data"], to: "new", from: "new" })] });

    const lines = renderRefilter(plan, "applied").split("\n");

    expect(lines.at(-1)).toBe("sf: 5 items examined, 1 became new, 0 were set aside, 1 changed axes, 0 had only their recorded terms updated");
    expect(lines.join("\n")).not.toContain("--apply");
  });

  it("says so under a section with no change", () => {
    const lines = renderRefilter(planOf({ examined: 3 }), "dry-run").split("\n");

    expect(lines.slice(0, 3)).toEqual(["filtered → new (0)", "  none", ""]);
    expect(lines).toContain("sf: 3 items examined, 0 would become new, 0 would be set aside, 0 would change axes, 0 would have only their recorded terms updated");
    expect(renderRefilter(planOf({ examined: 1 }), "dry-run")).toContain("sf: 1 item examined, ");
  });

  it("prints at most 50 rows per section, then how many more there are", () => {
    const many = Array.from({ length: REFILTER_MAX_ROWS + 7 }, (_, index) => change({ id: index + 1, title: `Title ${index + 1}` }));

    const text = renderRefilter(planOf({ examined: 100, becomeNew: many }), "dry-run");

    expect(REFILTER_MAX_ROWS).toBe(50);
    expect(text).toContain(`filtered → new (${many.length})`);
    expect(text).toContain("Title 50");
    expect(text).not.toContain("Title 51");
    expect(text).toContain("… and 7 more");
    // The summary counts every change, not the rows shown.
    expect(text).toContain("57 would become new");
  });

  it("prints no 'more' line when a section has exactly 50 rows", () => {
    const exact = Array.from({ length: REFILTER_MAX_ROWS }, (_, index) => change({ id: index + 1, title: `Title ${index + 1}` }));

    expect(renderRefilter(planOf({ becomeNew: exact }), "dry-run")).not.toContain("more");
  });

  it("cuts a long title and flattens its line breaks", () => {
    const text = renderRefilter(
      planOf({ becomeNew: [change({ title: `${"word ".repeat(30)}\nsecond line` })] }),
      "dry-run",
    );

    const row = text.split("\n")[2];
    expect(row).toMatch(/^sf\/a {4}word word/);
    expect(row.endsWith("…")).toBe(true);
    expect(row.length).toBeLessThan(90);
  });
});

describe("parseRefilterArgs", () => {
  it("reads the pack id and defaults to a dry run", () => {
    expect(parseRefilterArgs(["salesforce"])).toEqual({ ok: true, packId: "salesforce", apply: false });
  });

  it("reads --apply before or after the pack id", () => {
    expect(parseRefilterArgs(["salesforce", "--apply"])).toEqual({ ok: true, packId: "salesforce", apply: true });
    expect(parseRefilterArgs(["--apply", "salesforce"])).toEqual({ ok: true, packId: "salesforce", apply: true });
  });

  it("refuses a missing pack id", () => {
    expect(parseRefilterArgs([])).toMatchObject({ ok: false, message: expect.stringContaining("pack id") });
    expect(parseRefilterArgs(["--apply"])).toMatchObject({ ok: false, message: expect.stringContaining("pack id") });
  });

  it("refuses an unknown flag", () => {
    expect(parseRefilterArgs(["salesforce", "--force"])).toMatchObject({ ok: false, message: expect.stringContaining("--force") });
  });

  it("refuses a second pack id", () => {
    expect(parseRefilterArgs(["salesforce", "other"])).toMatchObject({ ok: false, message: expect.stringContaining("other") });
  });
});
