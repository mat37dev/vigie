import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { loadPacks } from "@/packs/load";
import { packConfigSchema } from "@/packs/schema";

const BASE = `id: demo
name: { fr: Démo, en: Demo }
description: { fr: Un pack, en: A pack }
terms: [demo]
axes: []
`;

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "vigie-decision-"));
  await mkdir(path.join(dir, "demo"));
  await writeFile(path.join(dir, "demo", "sources.yml"), "sources: []\n");
});

afterEach(async () => {
  await rm(dir, { recursive: true });
});

async function load(fields: string) {
  await writeFile(path.join(dir, "demo", "pack.yml"), `${BASE}decision: { ${fields} }\n`);
  const [pack] = await loadPacks(dir);
  return pack.config.decision;
}

const TEXT = "text: { fr: On composte, en: We compost }";
const DATE = "date: 2027-03-30";

describe("decision of a pack", () => {
  it("accepts a status, a day, a text in both languages and the addresses of its evidence", async () => {
    expect(
      await load(`status: final, ${DATE}, ${TEXT}, evidence: [/fr/items/12, "https://vigie.example.org/en/packs/demo/articles/clay"]`),
    ).toEqual({
      status: "final",
      date: "2027-03-30",
      text: { fr: "On composte", en: "We compost" },
      evidence: ["/fr/items/12", "https://vigie.example.org/en/packs/demo/articles/clay"],
    });
  });

  it("is optional", async () => {
    await writeFile(path.join(dir, "demo", "pack.yml"), BASE);
    const [pack] = await loadPacks(dir);
    expect(pack.config.decision).toBeUndefined();
  });

  it("lets a draft wait for its evidence", async () => {
    expect((await load(`status: draft, ${DATE}, ${TEXT}`))?.evidence).toEqual([]);
  });

  it.each([
    ["an unknown status", `status: done, ${DATE}, ${TEXT}`, 'decision.status: must be "draft" or "final"'],
    ["no status", `${DATE}, ${TEXT}`, 'decision.status: must be "draft" or "final"'],
    ["a day that does not exist", `status: draft, date: 2027-02-30, ${TEXT}`, "decision.date: is not a real date"],
    ["a missing English text", `status: draft, ${DATE}, text: { fr: On composte }`, "decision.text.en: "],
    ["an unknown field", `status: draft, ${DATE}, ${TEXT}, links: []`, "decision.links: unknown field"],
    ["a final decision without evidence", `status: final, ${DATE}, ${TEXT}`, "decision.evidence: a final decision needs at least one"],
    ["an item number alone", `status: draft, ${DATE}, ${TEXT}, evidence: [12]`, "decision.evidence[0]: must be the address of"],
    [
      "the address of another site",
      `status: draft, ${DATE}, ${TEXT}, evidence: [/fr/items/12, "https://seeds.example.org/swap"]`,
      "decision.evidence[1]: must be the address of",
    ],
    [
      "an article of another pack",
      `status: draft, ${DATE}, ${TEXT}, evidence: [/fr/packs/other/articles/clay]`,
      'decision.evidence[0]: is an article of the pack "other", not of this one',
    ],
    [
      "the same item twice, once in each language",
      `status: draft, ${DATE}, ${TEXT}, evidence: [/fr/items/12, /en/items/12]`,
      "decision.evidence[1]: is already in the list",
    ],
  ])("rejects %s", async (_case, fields, expected) => {
    await expect(load(fields)).rejects.toThrow(expected);
  });
});

describe("the example of packs/README.md", () => {
  it("is valid once added to the home-gardening pack", async () => {
    const readme = await readFile("packs/README.md", "utf8");
    const blocks = [...readme.matchAll(/```yaml\n([\s\S]*?)```/g)].map((match) => match[1]);
    const pack = blocks.find((block) => block.startsWith("id: home-gardening"));
    const decision = blocks.find((block) => block.includes("\ndecision:"));
    const config = packConfigSchema.parse({ ...parse(pack ?? ""), ...parse(decision ?? "") });
    expect(config.question).toBeDefined();
    expect(config.decision?.evidence).toHaveLength(3);
  });
});
