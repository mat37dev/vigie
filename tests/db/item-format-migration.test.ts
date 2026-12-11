import { readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { items } from "@/db/schema";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack } from "../helpers/inbox";

/** The statement of the migration that gives the stored items their format. */
const fill = readFileSync(new URL("../../drizzle/0011_item-format.sql", import.meta.url), "utf8")
  .split("--> statement-breakpoint")
  .map((statement) => statement.trim())
  .find((statement) => /^(--.*\n)*UPDATE "items"/.test(statement));

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  await addPack(db, "web", [
    { key: "blog" },
    { key: "show", category: "video-podcast" },
    { key: "sec", type: "sec-filings", url: "https://www.sec.gov/cgi-bin/browse-edgar?CIK=1" },
    { key: "stock", type: "stock-move", url: "https://finance.yahoo.com/quote/CRM" },
  ]);
});

afterEach(async () => {
  await closeTestDb(db);
});

describe("the migration that fills the format of stored items", () => {
  it("reads it from the source type, the link, and the video-podcast category", async () => {
    expect(fill).toBeDefined();
    const add = (sourceKey: string, url: string) => addItem(db, "web", { sourceKey, url });
    await add("blog", "https://css-tricks.com/a-post");
    await add("blog", "https://www.youtube.com/watch?v=abc");
    await add("blog", "https://youtu.be/abc");
    await add("blog", "https://podcasts.apple.com/fr/podcast/x/id1");
    await add("blog", "https://github.com/GouvernementFR/dsfr/releases/tag/v1.13.0");
    await add("blog", "https://www.figma.com/release-notes/?title=x");
    await add("blog", "https://notyoutube.com/watch?v=1");
    await add("show", "https://shoptalkshow.com/650");
    await add("show", "https://www.youtube.com/watch?v=def");
    await add("sec", "https://www.sec.gov/Archives/edgar/data/1/2-index.htm");
    await add("stock", "https://finance.yahoo.com/quote/CRM/history?d=2026-12-03");

    await db.execute(sql.raw(fill!));

    const rows = await db.select({ url: items.url, format: items.format }).from(items).orderBy(items.id);
    expect(Object.fromEntries(rows.map((row) => [row.url, row.format]))).toEqual({
      "https://css-tricks.com/a-post": "article",
      "https://www.youtube.com/watch?v=abc": "video",
      "https://youtu.be/abc": "video",
      "https://podcasts.apple.com/fr/podcast/x/id1": "podcast",
      "https://github.com/GouvernementFR/dsfr/releases/tag/v1.13.0": "release",
      "https://www.figma.com/release-notes/?title=x": "release",
      "https://notyoutube.com/watch?v=1": "article",
      "https://shoptalkshow.com/650": "podcast",
      "https://www.youtube.com/watch?v=def": "video",
      "https://www.sec.gov/Archives/edgar/data/1/2-index.htm": "filing",
      "https://finance.yahoo.com/quote/CRM/history?d=2026-12-03": "market",
    });
  });
});
