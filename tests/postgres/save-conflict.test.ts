import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import { fileURLToPath } from "node:url";
import { Client, Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { saveArticle } from "@/articles/queries";
import { articleVersion } from "@/articles/form";
import type { Db } from "@/db/client";
import { runMigrations } from "@/db/migrate";
import * as schema from "@/db/schema";
import { saveDigest } from "@/digests/queries";
import { digestVersion } from "@/digests/form";
import { versionOf } from "@/drafts/version";
import { emptySheetForm, sheetFormFromSheet } from "@/sheets/form";
import type { SheetInput } from "@/sheets/input";
import { editSheet, getSheet, keepItem, returnToInbox } from "@/sheets/queries";
import { addItem, addPack, addUser } from "../helpers/inbox";

/*
 * Two members who save the same document at the same moment, from the same version: exactly one save goes through. The
 * in-memory database of the other tests has a single connection, which runs the two transactions one after the other
 * whatever the code does, so these run on a real server, in a database of their own.
 */

const ROUNDS = 20;
const DATABASE_TIMEOUT = 180_000;
const NOW = new Date("2026-12-09T09:00:00Z");
const MEMBERS = ["ada", "bob"] as const;

const server = process.env.TEST_DATABASE_URL;
const database = `vigie_test_conflict_${process.pid}_${Date.now()}`;

let pool: Pool;
let db: Db;

async function onServer(statement: string): Promise<void> {
  const client = new Client({ connectionString: server });
  await client.connect();
  try {
    await client.query(statement);
  } finally {
    await client.end();
  }
}

beforeAll(async () => {
  if (!server) {
    throw new Error("Set TEST_DATABASE_URL to a throwaway Postgres server (see CONTRIBUTING.md)");
  }
  await onServer(`create database ${database}`);
  const url = new URL(server);
  url.pathname = `/${database}`;
  await runMigrations(url.href, fileURLToPath(new URL("../../drizzle", import.meta.url)));
  pool = new Pool({ connectionString: url.href });
  db = drizzle(pool, { schema });
  await addPack(db, "sf");
  for (const member of MEMBERS) await addUser(db, member);
}, DATABASE_TIMEOUT);

afterAll(async () => {
  await pool?.end();
  if (server) await onServer(`drop database if exists ${database}`);
}, DATABASE_TIMEOUT);

/**
 * Starts the two saves while another connection holds the row, and lets them go once both wait for it: they have then
 * both begun before either has written.
 */
async function together<T>(hold: string, save: (member: (typeof MEMBERS)[number]) => Promise<T>): Promise<T[]> {
  const gate = await pool.connect();
  try {
    await gate.query("begin");
    await gate.query(hold);
    const running = Promise.all(MEMBERS.map(save));
    running.catch(() => {});
    for (;;) {
      const { rows } = await pool.query<{ waiting: number }>(
        "select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'",
      );
      if (rows[0].waiting >= MEMBERS.length) break;
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    await gate.query("rollback");
    return await running;
  } finally {
    gate.release();
  }
}

/** The member whose save went through, after checking that the other one was refused with their version. */
function winnerOf(results: { status: string; conflict?: { savedBy: string | null } }[]): (typeof MEMBERS)[number] {
  expect(results.map((result) => result.status).sort()).toEqual(["conflict", "done"]);
  const winner = MEMBERS[results.findIndex((result) => result.status === "done")];
  expect(results.find((result) => result.status === "conflict")?.conflict?.savedBy).toBe(`Member ${winner}`);
  return winner;
}

const SHEET: SheetInput = {
  summary: "",
  summaryLang: "en",
  authorIdentity: true,
  intention: true,
  freshness: true,
  evidence: true,
  crossChecked: true,
  relevance: true,
  impact: "medium",
  impactNote: "It matters.",
  axis: "components",
  tags: [],
  links: [],
};

const sheetResult = (change: Awaited<ReturnType<typeof editSheet>>) =>
  typeof change === "boolean" ? { status: change ? "done" : "unchanged" } : { status: "conflict", conflict: change };

describe("two members who save at the same moment", () => {
  it("an article: one goes through", async () => {
    const text = { title: "First", slug: "first", body: "Text.", lang: "en" as const };
    const [{ id }] = await db.insert(schema.articles).values({ packId: "sf", ...text }).returning({ id: schema.articles.id });
    for (let round = 0; round < ROUNDS; round += 1) {
      const [row] = await db.select().from(schema.articles).where(eq(schema.articles.id, id));
      const base = articleVersion({ ...row, itemIds: [] }, false);
      const results = await together(`select id from articles where id = ${id} for update`, (userId) =>
        saveArticle(db, id, { ...text, slug: null, body: `${round} ${userId}`, itemIds: [] }, false, NOW, { userId, base }),
      );
      const winner = winnerOf(results);
      const [after] = await db.select().from(schema.articles).where(eq(schema.articles.id, id));
      expect(after).toMatchObject({ body: `${round} ${winner}`, updatedBy: winner });
    }
  });

  it("a digest: one goes through", async () => {
    const text = { title: "First", body: "Text.", lang: "en" as const };
    const [{ id }] = await db.insert(schema.digests).values({ packId: "sf", week: "2026-12-07", ...text }).returning({ id: schema.digests.id });
    for (let round = 0; round < ROUNDS; round += 1) {
      const [row] = await db.select().from(schema.digests).where(eq(schema.digests.id, id));
      const base = digestVersion({ ...row, itemIds: [] }, false);
      const results = await together(`select id from digests where id = ${id} for update`, (userId) =>
        saveDigest(db, id, { ...text, body: `${round} ${userId}`, itemIds: [] }, false, NOW, { userId, base }),
      );
      const winner = winnerOf(results);
      const [after] = await db.select().from(schema.digests).where(eq(schema.digests.id, id));
      expect(after).toMatchObject({ body: `${round} ${winner}`, updatedBy: winner });
    }
  });

  it("the first sheet of an item, then a correction of it: one goes through", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const id = await addItem(db, "sf");
      const hold = `select id from items where id = ${id} for update`;
      const write = (change: typeof keepItem | typeof editSheet, base: string) =>
        together(hold, async (userId) => sheetResult(await change(db, id, { ...SHEET, summary: `${change.name} ${userId}` }, { userId, base })));

      const first = winnerOf(await write(keepItem, versionOf(emptySheetForm("en"), false)));
      const written = (await getSheet(db, id))!;
      expect(written).toMatchObject({ summary: `keepItem ${first}`, authorId: first, updatedBy: first });

      const second = winnerOf(await write(editSheet, versionOf(sheetFormFromSheet(written), false)));
      expect(await getSheet(db, id)).toMatchObject({ summary: `editSheet ${second}`, authorId: first, updatedBy: second });
    }
  });

  it("a correction of a sheet and a return to the inbox end without a deadlock", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const id = await addItem(db, "sf");
      await keepItem(db, id, SHEET, { userId: "ada", base: null });
      const [edited, returned] = await together(`select id from items where id = ${id} for update`, async (userId) =>
        userId === "ada" ? editSheet(db, id, { ...SHEET, summary: "Edited." }, { userId, base: null }) : returnToInbox(db, id),
      );
      expect(returned).toBe(true);
      // Edited before the return, or not at all.
      expect((await getSheet(db, id))?.summary).toBe(edited === true ? "Edited." : "");
    }
  });
});
