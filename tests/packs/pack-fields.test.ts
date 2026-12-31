import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadPacks } from "@/packs/load";
import { PackError, showcaseOf } from "@/packs/schema";
import { makeSource } from "../helpers/packs";

const BASE = `id: demo
name: { fr: Démo, en: Demo }
description: { fr: Un pack, en: A pack }
terms: [demo]
axes: []
`;

const SOURCE = `sources:
  - id: example
    name: Example
    url: https://example.com/feed.xml
    type: rss
    lang: en
    category: official
    method: pull
    owner: octocat
`;

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "vigie-pack-fields-"));
  await mkdir(path.join(dir, "demo"));
});

afterEach(async () => {
  await rm(dir, { recursive: true });
});

async function load(packExtra: string, sourceExtra = "") {
  await writeFile(path.join(dir, "demo", "pack.yml"), `${BASE}${packExtra}`);
  await writeFile(path.join(dir, "demo", "sources.yml"), `${SOURCE}${sourceExtra}`);
  const [pack] = await loadPacks(dir);
  return pack;
}

describe("pack question and last readjustment", () => {
  it("accepts a question in both languages and a readjustment day", async () => {
    const pack = await load(`question:\n  fr: Où aller ?\n  en: Where to go?\nreadjusted: 2026-12-15\n`);
    expect(pack.config.question).toEqual({ fr: "Où aller ?", en: "Where to go?" });
    expect(pack.config.readjusted).toBe("2026-12-15");
  });

  it("keeps both fields optional", async () => {
    const pack = await load("");
    expect(pack.config.question).toBeUndefined();
    expect(pack.config.readjusted).toBeUndefined();
  });

  it("rejects a question without its English text", async () => {
    await expect(load(`question:\n  fr: Où aller ?\n`)).rejects.toThrow(PackError);
  });

  it("rejects a readjustment day that does not exist", async () => {
    await expect(load(`readjusted: 2026-02-30\n`)).rejects.toThrow(/is not a real date/);
  });
});

describe("log of the readjustments", () => {
  const entry = (fields: string) => `readjustments:\n  - ${fields}\n`;
  const SUMMARY = "summary: { fr: Un flux de moins, en: One feed less }";

  it("accepts a day, a pull request number and a summary in both languages", async () => {
    const pack = await load(entry(`{ date: 2026-12-15, pr: 113, ${SUMMARY} }`));
    expect(pack.config.readjustments).toEqual([
      { date: "2026-12-15", pr: 113, summary: { fr: "Un flux de moins", en: "One feed less" } },
    ]);
  });

  it("is optional, and may be empty", async () => {
    expect((await load("")).config.readjustments).toBeUndefined();
    expect((await load("readjustments: []\n")).config.readjustments).toEqual([]);
  });

  it.each([
    ["a day that does not exist", `{ date: 2026-02-30, pr: 1, ${SUMMARY} }`, "readjustments[0].date: is not a real date"],
    ["no pull request", `{ date: 2026-12-15, ${SUMMARY} }`, "readjustments[0].pr: must be a pull request number, such as 113"],
    ["a number written #113", `{ date: 2026-12-15, pr: "#113", ${SUMMARY} }`, "readjustments[0].pr: must be a pull request number, such as 113"],
    ["pull request 0", `{ date: 2026-12-15, pr: 0, ${SUMMARY} }`, "readjustments[0].pr: must be a pull request number, such as 113"],
    ["a missing English summary", "{ date: 2026-12-15, pr: 1, summary: { fr: Un flux de moins } }", "readjustments[0].summary.en: "],
    ["an unknown field", `{ date: 2026-12-15, pr: 1, ${SUMMARY}, reason: noise }`, "readjustments[0].reason: unknown field"],
    [
      "the same pull request twice",
      `{ date: 2026-12-15, pr: 1, ${SUMMARY} }\n  - { date: 2026-12-16, pr: 1, ${SUMMARY} }`,
      "readjustments[1].pr: duplicate pull request 1",
    ],
  ])("rejects %s", async (_case, fields, expected) => {
    await expect(load(entry(fields))).rejects.toThrow(expected);
  });
});

describe("excluded terms", () => {
  it("accepts a list in the pack and in a source, whatever the filter of the source", async () => {
    const pack = await load("exclude: [shares, stock*]\n", "    filter: all\n    exclude: [nightly]\n");
    expect(pack.config.exclude).toEqual(["shares", "stock*"]);
    expect(pack.sources[0].exclude).toEqual(["nightly"]);
  });

  it("keeps both lists optional", async () => {
    const pack = await load("");
    expect(pack.config.exclude).toBeUndefined();
    expect(pack.sources[0].exclude).toBeUndefined();
  });

  it("accepts an empty list", async () => {
    const pack = await load("exclude: []\n", "    exclude: []\n");
    expect(pack.config.exclude).toEqual([]);
    expect(pack.sources[0].exclude).toEqual([]);
  });

  it("accepts a term that is also in the pack terms", async () => {
    expect((await load("exclude: [demo]\n")).config.exclude).toEqual(["demo"]);
  });

  it("refuses a * before the end of a term and an empty term, and names the position", async () => {
    await expect(load("exclude: [shares, st*ck]\n")).rejects.toThrow(/^exclude\[1\]: a \* only works at the end/);
    await expect(load("", '    exclude: [" "]\n')).rejects.toThrow("sources[0].exclude[0]: must not be empty");
  });

  it("refuses a value that is not a list", async () => {
    await expect(load("exclude: shares\n")).rejects.toThrow(/^exclude: /);
    await expect(load("", "    exclude: nightly\n")).rejects.toThrow(/^sources\[0\]\.exclude: /);
  });
});

describe("showcase flag", () => {
  it("accepts true and false", async () => {
    expect((await load("", "    showcase: false\n")).sources[0].showcase).toBe(false);
    expect((await load("", "    showcase: true\n")).sources[0].showcase).toBe(true);
  });

  it("rejects a value that is not a boolean", async () => {
    await expect(load("", `    showcase: "yes"\n`)).rejects.toThrow(PackError);
  });
});

describe("showcaseOf", () => {
  it("puts the official sources in the official feed by default", () => {
    expect(showcaseOf(makeSource("a", { category: "official" }))).toBe(true);
    expect(showcaseOf(makeSource("b", { category: "press" }))).toBe(false);
    expect(showcaseOf(makeSource("c", { category: "video-podcast" }))).toBe(false);
  });

  it("lets the flag decide when it is written", () => {
    expect(showcaseOf(makeSource("a", { category: "official", showcase: false }))).toBe(false);
    expect(showcaseOf(makeSource("b", { category: "video-podcast", showcase: true }))).toBe(true);
  });
});
