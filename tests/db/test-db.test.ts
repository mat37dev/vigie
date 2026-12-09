import { afterEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { packs } from "@/db/schema";
import { closeTestDb, createTestDb } from "../helpers/db";
import { makePack } from "../helpers/packs";

const open: Db[] = [];

async function newDb(): Promise<Db> {
  const db = await createTestDb();
  open.push(db);
  return db;
}

afterEach(async () => {
  await Promise.all(open.splice(0).map((db) => closeTestDb(db)));
});

describe("createTestDb", () => {
  it("gives every test an empty, migrated database of its own", async () => {
    const first = await newDb();
    await first.insert(packs).values({ id: "one", config: makePack("one", []).config });

    const second = await newDb();

    expect(await first.select().from(packs)).toHaveLength(1);
    expect(await second.select().from(packs)).toEqual([]);
  });

  it("is not affected by what an earlier database did or by its closing", async () => {
    const first = await newDb();
    await first.insert(packs).values({ id: "left-behind", config: makePack("left-behind", []).config });
    await closeTestDb(first);
    open.splice(open.indexOf(first), 1);

    const second = await newDb();

    expect(await second.select().from(packs)).toEqual([]);
    await second.insert(packs).values({ id: "two", config: makePack("two", []).config });
    expect(await second.select().from(packs)).toHaveLength(1);
  });
});
