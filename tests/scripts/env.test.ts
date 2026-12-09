import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadDotEnv } from "../../scripts/env";

const NAMES = ["VIGIE_TEST_LOADED", "VIGIE_TEST_KEPT", "VIGIE_TEST_QUOTED"];

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "vigie-env-"));
  for (const name of NAMES) delete process.env[name];
});

afterEach(async () => {
  for (const name of NAMES) delete process.env[name];
  await rm(dir, { recursive: true, force: true });
});

describe("loadDotEnv", () => {
  it("loads the variables of the .env file of the directory", async () => {
    await writeFile(path.join(dir, ".env"), 'VIGIE_TEST_LOADED=hello\nVIGIE_TEST_QUOTED="two words"\n');

    expect(loadDotEnv(dir)).toBe(true);

    expect(process.env.VIGIE_TEST_LOADED).toBe("hello");
    expect(process.env.VIGIE_TEST_QUOTED).toBe("two words");
  });

  it("does not override a variable that is already set", async () => {
    process.env.VIGIE_TEST_KEPT = "from-the-environment";
    await writeFile(path.join(dir, ".env"), "VIGIE_TEST_KEPT=from-the-file\nVIGIE_TEST_LOADED=hello\n");

    loadDotEnv(dir);

    expect(process.env.VIGIE_TEST_KEPT).toBe("from-the-environment");
    expect(process.env.VIGIE_TEST_LOADED).toBe("hello");
  });

  it("does nothing, without an error, when there is no .env file", () => {
    expect(loadDotEnv(dir)).toBe(false);
    expect(process.env.VIGIE_TEST_LOADED).toBeUndefined();
  });

  it("does nothing when .env is not a file", async () => {
    await mkdir(path.join(dir, ".env"));

    expect(loadDotEnv(dir)).toBe(false);
  });
});
