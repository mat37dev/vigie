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
