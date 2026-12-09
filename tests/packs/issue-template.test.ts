import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { CATEGORIES } from "@/packs/schema";

type Field = { type: string; id?: string; attributes?: { options?: string[] } };

async function options(id: string): Promise<string[]> {
  const file = fileURLToPath(new URL("../../.github/ISSUE_TEMPLATE/source.yml", import.meta.url));
  const template = parse(await readFile(file, "utf8")) as { body: Field[] };
  return template.body.find((field) => field.id === id)?.attributes?.options ?? [];
}

describe("source suggestion template", () => {
  it("offers exactly the categories a source can have", async () => {
    expect(await options("category")).toEqual([...CATEGORIES]);
  });

  it("offers exactly the languages a source can have", async () => {
    expect(await options("language")).toEqual(["English", "French"]);
  });
});
