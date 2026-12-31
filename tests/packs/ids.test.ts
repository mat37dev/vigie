import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateStaticParams } from "@/app/[locale]/packs/[id]/layout";
import { listPackIds } from "@/packs/ids";
import { parsePackId } from "@/public/params";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "vigie-ids-"));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

describe("the pack ids known at build time", () => {
  it("are the folders of the pack files, without a database", async () => {
    await mkdir(path.join(dir, "salesforce"));
    await mkdir(path.join(dir, "design-web"));
    await mkdir(path.join(dir, "Not A Pack"));
    await writeFile(path.join(dir, "README.md"), "");

    expect(await listPackIds(dir)).toEqual(["design-web", "salesforce"]);
    vi.stubEnv("PACKS_DIR", dir);
    expect(await generateStaticParams()).toEqual([{ id: "design-web" }, { id: "salesforce" }]);
  });

  it("fall back to an id that names no pack, since the build refuses an empty list", async () => {
    for (const empty of [dir, path.join(dir, "missing")]) {
      expect(await listPackIds(empty)).toEqual([]);
      vi.stubEnv("PACKS_DIR", empty);
      const params = await generateStaticParams();
      expect(params).toHaveLength(1);
      expect(parsePackId(params[0].id)).toBeNull();
    }
  });
});
