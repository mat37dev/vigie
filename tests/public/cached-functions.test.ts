import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/*
 * What the tests of the pages cannot see: under Vitest the `"use cache"` directive does nothing, so these read the
 * sources instead.
 */

const src = fileURLToPath(new URL("../../src", import.meta.url));
const CACHED = ["public/cached-packs.ts", "public/cached.ts"];
/** The preview images, made from the texts they are asked with and nothing else. */
const DRAWN = "public/cached-preview.ts";
const read = (file: string) => readFileSync(path.join(src, file), "utf8");
const files = readdirSync(src, { recursive: true, encoding: "utf8" })
  .map((file) => file.replaceAll("\\", "/"))
  .filter((file) => /\.tsx?$/.test(file));

describe("the cached functions", () => {
  it.each(CACHED)("of %s all use the cache shared by the instances, and say their tags and life first", (file) => {
    const source = read(file);
    const functions = source.match(/^export async function /gm) ?? [];
    const cached = source.match(/^export async function .*\{\n {2}"use cache: remote";\n {2}publicEntry\(.*\);$/gm) ?? [];

    expect(functions.length).toBeGreaterThan(0);
    expect(cached.length).toBe(functions.length);
    // Nothing else is exported, or it would look cached and not be.
    expect(source.match(/^export (?!async function|type)/gm)).toBeNull();
  });

  it("are the only ones: a cache of one instance would keep an item that another instance removed", () => {
    expect(files.filter((file) => /^\s*"use cache/m.test(read(file)))).toEqual([...CACHED, DRAWN].sort());
  });

  it("draw a preview image for its address alone: no page loads the drawing and its fonts", () => {
    const importers = (module: string) => files.filter((file) => new RegExp(`from "(@/public|\\.)/${module}"`).test(read(file)));

    expect(importers("preview-image")).toEqual([DRAWN]);
    expect(importers("cached-preview")).toEqual(["public/preview-response.ts"]);
    expect(importers("preview-response").every((file) => file.endsWith("/preview.png/route.ts"))).toBe(true);
  });

  it("draw a preview image without reading anything, so it has no tag to be expired by", () => {
    const source = read(DRAWN);

    expect(source.match(/^export /gm)).toHaveLength(1);
    expect(source).toMatch(/^export async function .*\{\n {2}"use cache: remote";\n {2}cacheLife\(/m);
    expect(source).not.toMatch(/getDb|queries|cached-packs/);
  });

  it("are read through src/public/request.ts alone, which waits for a request and bounds what is asked", () => {
    const readers = files.filter((file) => /from "(@\/public|\.)\/cached(-packs)?"/.test(read(file)));

    expect(readers.sort()).toEqual(["public/cached.ts", "public/request.ts"]);
  });

  it("never serve the member area, the sign-in page or a command", () => {
    const pages = files.filter((file) => /from "(@\/public|\.)\/request"/.test(read(file)));

    expect(pages.length).toBeGreaterThan(10);
    for (const file of pages) {
      expect(file).not.toMatch(/^app\/\[locale\]\/(app|login)\//);
      expect(file).not.toMatch(/commands|actions/);
    }
  });
});
