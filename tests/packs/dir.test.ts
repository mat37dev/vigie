import path from "node:path";
import { describe, expect, it } from "vitest";
import { packsDir } from "@/packs/dir";

describe("packsDir", () => {
  it("is the packs folder of the working directory by default", () => {
    expect(packsDir({})).toBe(path.resolve("packs"));
  });

  it("ignores an empty or blank PACKS_DIR", () => {
    expect(packsDir({ PACKS_DIR: "" })).toBe(path.resolve("packs"));
    expect(packsDir({ PACKS_DIR: "  " })).toBe(path.resolve("packs"));
  });

  it("resolves a relative PACKS_DIR from the working directory", () => {
    expect(packsDir({ PACKS_DIR: "e2e/fixtures/packs" })).toBe(path.resolve("e2e/fixtures/packs"));
  });

  it("keeps an absolute PACKS_DIR", () => {
    const absolute = path.resolve("elsewhere", "my-packs");

    expect(packsDir({ PACKS_DIR: absolute })).toBe(absolute);
  });

  it("reads the process environment when none is given", () => {
    const before = process.env.PACKS_DIR;
    process.env.PACKS_DIR = "mine";
    try {
      expect(packsDir()).toBe(path.resolve("mine"));
    } finally {
      if (before === undefined) delete process.env.PACKS_DIR;
      else process.env.PACKS_DIR = before;
    }
  });
});
