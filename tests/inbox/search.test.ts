import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fold } from "@/collect/filter";
import type { Db } from "@/db/client";
import { itemSheets, packs } from "@/db/schema";
import { inboxPath } from "@/inbox/params";
import { listInbox, markRead } from "@/inbox/queries";
import { foldedSql, likePattern, parseSearch, SEARCH_MAX_LENGTH, searchWords } from "@/inbox/search";
import { parseRetainedFilters, retainedPath } from "@/retained/params";
import { listRetained } from "@/retained/queries";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack, addUser } from "../helpers/inbox";

const PACK = "salesforce";

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  await addUser(db, "alice");
  await addPack(db, PACK, [
    { key: "mine", owner: "alice" },
    { key: "theirs", owner: "bob" },
  ]);
  await addPack(db, "other", [{ key: "feed" }]);
});

afterEach(async () => {
  await closeTestDb(db);
});

/** The titles an inbox search lists, in order. */
async function inboxTitles(search: string | undefined, opts: { unreadOnly?: boolean; ownerHandle?: string } = {}) {
  const { items } = await listInbox(db, { packId: PACK, page: 1, readerId: "alice", search, ...opts });
  return items.map((item) => item.title).sort();
}

describe("parseSearch and searchWords", () => {
  it("trims, collapses spaces, cuts to the maximum and drops an empty search", () => {
    expect(parseSearch("  Agent   Force \n")).toBe("Agent Force");
    expect(parseSearch("   ")).toBeUndefined();
    expect(parseSearch(undefined)).toBeUndefined();
    expect(parseSearch(["a"])).toBeUndefined();
    expect(parseSearch("x".repeat(SEARCH_MAX_LENGTH + 20))).toHaveLength(SEARCH_MAX_LENGTH);
  });

  it("drops the characters Postgres refuses: controls, and half of a character left by the cut", () => {
    expect(parseSearch("agent\u0000force")).toBe("agent force");
    expect(parseSearch("\u0000")).toBeUndefined();
    expect(parseSearch(`${"x".repeat(SEARCH_MAX_LENGTH - 1)}\u{1F600}`)).toBe("x".repeat(SEARCH_MAX_LENGTH - 1));
  });

  it("folds the words like the pack terms, each once", () => {
    expect(searchWords("Été  ÉTÉ l’API")).toEqual(["ete", "l'api"]);
  });

  it("keeps a hyphenated word whole, unlike the pack terms", () => {
    expect(searchWords("e-mail record-triggered")).toEqual(["e-mail", "record-triggered"]);
  });
});

describe("likePattern", () => {
  it("makes %, _ and the backslash match literally", () => {
    expect(likePattern("50%")).toBe("%50\\%%");
    expect(likePattern("a_b")).toBe("%a\\_b%");
    expect(likePattern("c:\\x")).toBe("%c:\\\\x%");
    expect(likePattern("l'api")).toBe("%l'api%");
  });
});

describe("foldedSql", () => {
  it("folds stored text in SQL exactly as the collector folds it in JavaScript", async () => {
    const text = "ÀÁÂÃÄÅàáâãäå Çç ÈÉÊËèéêë ÌÍÎÏìíîï Ññ ÒÓÔÕÖòóôõö ÙÚÛÜùúûü ÝŸýÿ ‘’ʼ` Hello   World\tTab";
    // Any table does: one row of it carries the expression.
    const [row] = await db.select({ folded: foldedSql(sql`${text}::text`) }).from(packs).limit(1);
    expect(row.folded).toBe(fold(text));
  });
});

describe("listInbox with a search", () => {
  beforeEach(async () => {
    await addItem(db, PACK, { sourceKey: "mine", title: "Élan des équipes", excerpt: "Rien" });
    await addItem(db, PACK, { sourceKey: "theirs", title: "Release notes", excerpt: "Les nouveautés de l’été" });
    await addItem(db, PACK, { sourceKey: "mine", title: "Prix en hausse de 50%", excerpt: "Tarifs" });
    await addItem(db, PACK, { sourceKey: "mine", title: "Prix en hausse de 500 euros", excerpt: "Tarifs" });
    await addItem(db, PACK, { sourceKey: "theirs", title: "snake_case et camelCase", excerpt: "Style" });
    await addItem(db, PACK, { sourceKey: "theirs", title: "snakeXcase", excerpt: "Style" });
    await addItem(db, PACK, { sourceKey: "mine", title: "Kept élan", state: "retained" });
    await addItem(db, "other", { sourceKey: "feed", title: "Élan ailleurs" });
  });

  it("ignores case and accents, both in the words and in the text", async () => {
    expect(await inboxTitles("elan")).toEqual(["Élan des équipes"]);
    expect(await inboxTitles("ÉLAN")).toEqual(["Élan des équipes"]);
    expect(await inboxTitles("équipe")).toEqual(["Élan des équipes"]);
  });

  it("finds a word in the title or in the excerpt, and needs every word", async () => {
    expect(await inboxTitles("ete")).toEqual(["Release notes"]);
    // A typographic apostrophe in the text matches a straight one typed.
    expect(await inboxTitles("l'été")).toEqual(["Release notes"]);
    expect(await inboxTitles("release ete")).toEqual(["Release notes"]);
    expect(await inboxTitles("release elan")).toEqual([]);
  });

  it("matches % and _ literally", async () => {
    expect(await inboxTitles("50%")).toEqual(["Prix en hausse de 50%"]);
    expect(await inboxTitles("snake_case")).toEqual(["snake_case et camelCase"]);
    expect(await inboxTitles("%")).toEqual(["Prix en hausse de 50%"]);
    expect(await inboxTitles("_")).toEqual(["snake_case et camelCase"]);
    expect(await inboxTitles("\"quoted\" 'x")).toEqual([]);
  });

  it("stays within the pack and the items to triage, and combines with the other filters", async () => {
    // Neither the kept item nor the other pack's item is found.
    expect(await inboxTitles("élan")).toEqual(["Élan des équipes"]);
    expect(await inboxTitles("prix", { ownerHandle: "alice" })).toEqual(["Prix en hausse de 50%", "Prix en hausse de 500 euros"]);
    expect(await inboxTitles("style", { ownerHandle: "alice" })).toEqual([]);
    const [read] = (await listInbox(db, { packId: PACK, page: 1, search: "500" })).items;
    await markRead(db, read.id, "alice");
    expect(await inboxTitles("prix", { unreadOnly: true })).toEqual(["Prix en hausse de 50%"]);
  });

  it("counts the items of the view in `shown`, and the whole inbox in `total` and `unread`", async () => {
    const result = await listInbox(db, { packId: PACK, page: 1, readerId: "alice", search: "prix" });
    expect(result).toMatchObject({ total: 6, unread: 6, shown: 2 });
    const all = await listInbox(db, { packId: PACK, page: 1, readerId: "alice" });
    expect(all.shown).toBe(6);
  });
});

describe("listRetained with a search", () => {
  async function addRetained(packId: string, title: string, summary: string, axis = "components"): Promise<void> {
    const id = await addItem(db, packId, {
      sourceKey: packId === PACK ? "mine" : "feed",
      title,
      excerpt: "Extrait",
      state: "retained",
      decidedAt: new Date(),
    });
    await db.insert(itemSheets).values({
      itemId: id,
      summary,
      summaryLang: "fr",
      authorIdentity: true,
      intention: true,
      freshness: true,
      evidence: true,
      crossChecked: true,
      relevance: true,
      impact: "low",
      impactNote: "Note",
      axis,
    });
  }

  it("finds words in the title, the excerpt or the summary of the sheet, within the pack and the filters", async () => {
    await addRetained(PACK, "Agentforce arrive", "Un agent pour le service client.");
    await addRetained(PACK, "Release", "Les déploiements deviennent plus rapides.", "other-axis");
    await addRetained("other", "Agentforce ailleurs", "Déploiement");
    // A new item is never on the Retained page.
    await addItem(db, PACK, { sourceKey: "mine", title: "Agentforce encore" });

    const titles = async (search: string, axis?: string) =>
      (await listRetained(db, { packId: PACK, page: 1, search, axis })).items.map((item) => item.title);

    expect(await titles("AGENTFORCE")).toEqual(["Agentforce arrive"]);
    expect(await titles("deploiement")).toEqual(["Release"]);
    expect(await titles("extrait")).toHaveLength(2);
    expect(await titles("deploiement", "components")).toEqual([]);
    expect((await listRetained(db, { packId: PACK, page: 1, search: "service client" })).total).toBe(1);
  });
});

describe("the search in the address", () => {
  it("is kept by the inbox path with the other filters", () => {
    expect(inboxPath("fr", { pack: PACK, mine: true, unread: true, q: "été 50%" })).toBe(
      "/fr/app/inbox?pack=salesforce&mine=1&unread=1&q=%C3%A9t%C3%A9+50%25",
    );
  });

  it("is read and written by the Retained page, last, after the filters", () => {
    const filters = parseRetainedFilters({ q: "  agent  force ", lang: "fr" }, { axes: [], authors: [] });
    expect(filters).toEqual({ lang: "fr", q: "agent force" });
    expect(retainedPath("en", { pack: PACK, ...filters })).toBe("/en/app/retained?pack=salesforce&lang=fr&q=agent+force");
    expect(parseRetainedFilters({ q: "   " }, { axes: [], authors: [] })).toEqual({});
  });
});
