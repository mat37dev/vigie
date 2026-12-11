import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadPacks } from "@/packs/load";
import { PackError } from "@/packs/schema";

const fixtures = fileURLToPath(new URL("../fixtures/packs", import.meta.url));

function fixture(name: string): string {
  return path.join(fixtures, name);
}

async function rejection(name: string): Promise<PackError> {
  const error = await loadPacks(fixture(name)).then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(PackError);
  return error as PackError;
}

describe("loadPacks", () => {
  it("loads a valid pack", async () => {
    const packs = await loadPacks(fixture("valid"));

    expect(packs).toHaveLength(1);
    expect(packs[0].config.id).toBe("web-performance");
    expect(packs[0].config.tags).toEqual(["frontend"]);
    expect(packs[0].config.axes[0].queries).toEqual([]);
    expect(packs[0].sources).toHaveLength(2);
    expect(packs[0].sources[0].filter).toBe("terms");
    expect(packs[0].sources[1].filter).toBe("all");
  });

  it("rejects a duplicate source id", async () => {
    const error = await rejection("duplicate-source-id");

    expect(error.file).toBe("web-performance/sources.yml");
    expect(error.message).toContain("sources[1].id");
    expect(error.message).toContain("web-dev");
  });

  it("rejects the source id reserved for the items added by hand", async () => {
    const error = await rejection("reserved-source-id");

    expect(error.file).toBe("web-performance/sources.yml");
    expect(error.message).toContain("sources[1].id");
    expect(error.message).toContain("reserved");
  });

  it("rejects an unknown category", async () => {
    const error = await rejection("unknown-category");

    expect(error.file).toBe("web-performance/sources.yml");
    expect(error.message).toContain("sources[1].category");
  });

  it("rejects a missing English name", async () => {
    const error = await rejection("missing-english-name");

    expect(error.file).toBe("web-performance/pack.yml");
    expect(error.message).toContain("name.en");
  });

  it("rejects a non-http url", async () => {
    const error = await rejection("non-http-url");

    expect(error.file).toBe("web-performance/sources.yml");
    expect(error.message).toContain("sources[0].url");
  });

  it("rejects a pack whose id differs from its folder", async () => {
    const error = await rejection("id-mismatch");

    expect(error.file).toBe("web-performance/pack.yml");
    expect(error.message).toContain("id");
    expect(error.message).toContain("other-id");
  });

  it("ignores packs/README.md", async () => {
    const packs = await loadPacks(fixture("readme-ignored"));

    expect(packs.map((pack) => pack.config.id)).toEqual(["web-performance"]);
  });

  it("rejects a pack folder without pack.yml", async () => {
    const error = await rejection("missing-pack-yml");

    expect(error.file).toBe("web-performance/pack.yml");
  });

  it("rejects a duplicate axis id", async () => {
    const error = await rejection("duplicate-axis-id");

    expect(error.file).toBe("web-performance/pack.yml");
    expect(error.message).toContain("axes[1].id");
  });

  it("rejects an invalid owner", async () => {
    const error = await rejection("bad-owner");

    expect(error.file).toBe("web-performance/sources.yml");
    expect(error.message).toContain("sources[0].owner");
  });

  it("rejects an empty terms list", async () => {
    const error = await rejection("empty-terms");

    expect(error.file).toBe("web-performance/pack.yml");
    expect(error.message).toContain("terms");
  });

  it("rejects a term with a * before its end, and says how to fix it", async () => {
    const error = await rejection("star-inside-term");

    expect(error.file).toBe("web-performance/pack.yml");
    expect(error.message).toContain("terms[1]");
    expect(error.message).toContain("write each form in full");
  });

  it("rejects a keyword made only of *, and accepts one that ends with it", async () => {
    const error = await rejection("star-inside-keyword");

    expect(error.message).toContain("axes[0].keywords.en[1]");
    expect(error.message).not.toContain("keywords.fr");
  });

  it("rejects an unknown field of pack.yml and names the field and the file", async () => {
    const error = await rejection("unknown-field");

    expect(error.file).toBe("web-performance/pack.yml");
    expect(error.message).toBe("colour: unknown field");
  });

  it("rejects an unknown field of a source and names the field, the position and the file", async () => {
    const error = await rejection("unknown-source-field");

    expect(error.file).toBe("web-performance/sources.yml");
    expect(error.message).toBe("sources[0].priority: unknown field");
  });

  it("applies the defaults of the optional fields", async () => {
    const [pack] = await loadPacks(fixture("minimal"));

    expect(pack.config.tags).toEqual([]);
    expect(pack.config.axes[0].queries).toEqual([]);
    expect(pack.sources[0].filter).toBe("terms");
  });

  it("rejects an invalid YAML file and names it", async () => {
    const error = await rejection("invalid-yaml");

    expect(error.file).toBe("web-performance/pack.yml");
    expect(error.message).toMatch(/^invalid YAML: /);
  });

  it("rejects an invalid sources.yml and names it", async () => {
    const error = await rejection("invalid-yaml-sources");

    expect(error.file).toBe("web-performance/sources.yml");
    expect(error.message).toMatch(/^invalid YAML: /);
  });

  it("rejects a pack folder without sources.yml", async () => {
    const error = await rejection("missing-sources-yml");

    expect(error.file).toBe("web-performance/sources.yml");
    expect(error.message).toBe("file is missing");
  });

  it("rejects an empty pack.yml", async () => {
    const error = await rejection("empty-file");

    expect(error.file).toBe("web-performance/pack.yml");
    expect(error.message).toContain("expected object");
  });

  it("returns packs sorted by id", async () => {
    const packs = await loadPacks(fixture("sorted"));

    expect(packs.map((pack) => pack.config.id)).toEqual(["alpha", "mid", "zeta"]);
  });

  it("returns an empty list for an empty directory", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "vigie-packs-"));
    try {
      await expect(loadPacks(dir)).resolves.toEqual([]);
    } finally {
      await rm(dir, { recursive: true });
    }
  });
});
