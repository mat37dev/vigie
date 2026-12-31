import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { filterSamples, type NewItem } from "@/db/schema";
import { listTermReadjustment, TERM_MIN_SORTED } from "@/sources/terms";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack } from "../helpers/inbox";

const PACK = "salesforce";
const NOW = new Date("2026-12-09T12:00:00Z");
const IN_WINDOW = new Date("2026-12-01T00:00:00Z");

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  await addPack(db, PACK, [
    { key: "blog" },
    { key: "official", filter: "all" },
    { key: "manual", type: "manual", filter: "all", owner: "" },
  ]);
  await addPack(db, "other", [{ key: "blog" }]);
});

afterEach(async () => {
  await closeTestDb(db);
});

async function sorted(
  state: "retained" | "discarded",
  matchedTerms: string[] | null,
  count = 1,
  overrides: Partial<NewItem> & { sourceKey?: string } = {},
) {
  for (let index = 0; index < count; index += 1) {
    await addItem(db, PACK, { sourceKey: "blog", state, decidedAt: IN_WINDOW, decidedBy: "u", matchedTerms, ...overrides });
  }
}

const read = (terms: string[], days: 30 | 90 = 30) => listTermReadjustment(db, { id: PACK, config: { terms } }, { days, now: NOW });

describe("listTermReadjustment", () => {
  it("gives each term the decisions on the items it let in, kept / (kept + discarded)", async () => {
    await sorted("retained", ["Salesforce", "Agentforce"], 9);
    await sorted("discarded", ["Agentforce"], 3);

    const { rows, unrecorded, ungated } = await read(["Salesforce", "Agentforce"]);

    expect(rows).toEqual([
      { term: "Agentforce", retained: 9, discarded: 3, rate: 0.75, fewItems: false, removed: false },
      { term: "Salesforce", retained: 9, discarded: 0, rate: 1, fewItems: true, removed: false },
    ]);
    expect([unrecorded, ungated]).toEqual([0, 0]);
  });

  it("has no rate for a term with nothing sorted, rather than zero, and says how many items have no terms", async () => {
    await sorted("discarded", null, 4);
    await sorted("retained", null, 1);

    const { rows, unrecorded, ungated } = await read(["Salesforce"]);

    expect(rows).toEqual([{ term: "Salesforce", retained: 0, discarded: 0, rate: null, fewItems: false, removed: false }]);
    expect([unrecorded, ungated]).toEqual([5, 0]);
  });

  it("leaves out the items no term let in: from a source that keeps everything, or added by hand", async () => {
    await sorted("discarded", ["Salesforce"], 2, { sourceKey: "official" });
    await sorted("discarded", [], 1, { sourceKey: "official" });
    await sorted("retained", null, 1, { sourceKey: "manual" });
    // From a source that kept everything then, and is filtered now.
    await sorted("retained", [], 1);

    const { rows, unrecorded, ungated } = await read(["Salesforce"]);

    expect(rows[0]).toMatchObject({ retained: 0, discarded: 0, rate: null });
    expect([unrecorded, ungated]).toEqual([0, 5]);
  });

  it("counts a rescued item for no term, even one an exclusion set aside in spite of its terms", async () => {
    await sorted("retained", ["Salesforce"], 2);
    for (const matchedTerms of [["Salesforce"], [], null]) {
      const itemId = await addItem(db, PACK, { sourceKey: "blog", state: "retained", decidedAt: IN_WINDOW, matchedTerms });
      await db.insert(filterSamples).values({ packId: PACK, week: "2026-11-30", itemId, sourceId: `${PACK}/blog`, rescuedAt: IN_WINDOW });
    }
    // Drawn, never rescued, then let in by the terms.
    const letIn = await addItem(db, PACK, { sourceKey: "blog", state: "discarded", decidedAt: IN_WINDOW, matchedTerms: ["Salesforce"] });
    await db.insert(filterSamples).values({ packId: PACK, week: "2026-11-30", itemId: letIn, sourceId: `${PACK}/blog` });

    expect(await read(["Salesforce"])).toMatchObject({ rows: [{ retained: 2, discarded: 1 }], unrecorded: 0, ungated: 3 });
  });

  it("counts a term written with a hyphen, a space or capitals once, as the pack writes it now", async () => {
    await sorted("discarded", ["Record-Triggered flow"], 2);
    await sorted("retained", ["record triggered flow"], 3);

    const { rows } = await read(["record-triggered flow", "record triggered flow"]);

    expect(rows).toEqual([{ term: "record-triggered flow", retained: 3, discarded: 2, rate: 0.6, fewItems: true, removed: false }]);
  });

  it("keeps a term that left the pack while it has decisions, and says so", async () => {
    await sorted("discarded", ["Trailhead"], 1);

    expect((await read(["Salesforce"])).rows.find((row) => row.term === "Trailhead")).toMatchObject({ discarded: 1, removed: true });
  });

  it("only counts the decisions of the window, on this pack", async () => {
    await sorted("discarded", ["Salesforce"], 1, { decidedAt: new Date("2026-11-09T23:59:59Z") }); // just before
    await sorted("discarded", null, 1, { decidedAt: new Date("2026-11-09T23:59:59Z") });
    await sorted("retained", ["Salesforce"], 1, { decidedAt: new Date("2026-11-10T00:00:00Z") }); // its first instant
    for (const state of ["new", "filtered", "expired"] as const) {
      await addItem(db, PACK, { sourceKey: "blog", state, matchedTerms: ["Salesforce"], decidedAt: IN_WINDOW });
    }
    await addItem(db, "other", { sourceKey: "blog", state: "discarded", matchedTerms: ["Salesforce"], decidedAt: IN_WINDOW });

    expect(await read(["Salesforce"])).toMatchObject({ rows: [{ retained: 1, discarded: 0 }], unrecorded: 0 });
    expect(await read(["Salesforce"], 90)).toMatchObject({ rows: [{ retained: 1, discarded: 1 }], unrecorded: 1 });
  });

  it("puts the lowest rates first, then the terms with few items, then those with none", async () => {
    await sorted("discarded", ["one-off"], 1);
    await sorted("discarded", ["noisy"], TERM_MIN_SORTED);
    await sorted("retained", ["good"], TERM_MIN_SORTED);

    const { rows } = await read(["unused", "good", "one-off", "noisy"]);

    expect(rows.map((row) => [row.term, row.fewItems])).toEqual([["noisy", false], ["good", false], ["one-off", true], ["unused", false]]);
  });
});
