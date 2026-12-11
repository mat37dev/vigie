import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { getSheetItem } from "@/sheets/queries";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack } from "../helpers/inbox";

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  await addPack(db, "salesforce");
});

afterEach(async () => {
  await closeTestDb(db);
});

describe("getSheetItem", () => {
  it("reads the item with its source name and its pack's axes, whatever its state", async () => {
    for (const state of ["new", "retained", "discarded", "filtered"] as const) {
      const id = await addItem(db, "salesforce", { title: `A ${state} post`, state, axes: ["components"] });

      const item = await getSheetItem(db, id);

      expect(item).toMatchObject({
        id,
        title: `A ${state} post`,
        excerpt: "An excerpt",
        state,
        axes: ["components"],
        sourceName: "Source feed",
      });
      expect(item?.packConfig.axes.map((axis) => axis.id)).toEqual(["components"]);
    }
  });

  it("names the other sources that brought the same link", async () => {
    await addPack(db, "other", [
      { key: "blog", name: "Blog" },
      { key: "news", name: "News" },
    ]);
    const relayed = await addItem(db, "other", { sourceKey: "blog", alsoSeenIn: ["other/news"] });
    const alone = await addItem(db, "other", { sourceKey: "blog" });

    expect((await getSheetItem(db, relayed))?.alsoSeenIn).toEqual(["News"]);
    expect((await getSheetItem(db, alone))?.alsoSeenIn).toEqual([]);
  });

  it("is null for an unknown item", async () => {
    expect(await getSheetItem(db, 999_999)).toBeNull();
  });
});
