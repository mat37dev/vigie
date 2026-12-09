import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadPacks } from "@/packs/load";
import { type Pack, PackError, sourceAddress } from "@/packs/schema";

const PACK = `id: demo
name: { fr: Démo, en: Demo }
description: { fr: Un pack, en: A pack }
terms: [demo]
axes: []
`;

const COMMON = `    name: Example
    lang: en
    category: official
    method: pull
    owner: octocat
`;

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "vigie-source-types-"));
  await mkdir(path.join(dir, "demo"));
  await writeFile(path.join(dir, "demo", "pack.yml"), PACK);
});

afterEach(async () => {
  await rm(dir, { recursive: true });
});

/** Load a pack whose single source has the given type-specific lines, after the common ones. */
async function load(lines: string): Promise<Pack> {
  await writeFile(path.join(dir, "demo", "sources.yml"), `sources:\n  - id: example\n${COMMON}${lines}`);
  const [pack] = await loadPacks(dir);
  return pack;
}

async function problem(lines: string): Promise<string> {
  const error = await load(lines).then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(PackError);
  expect((error as PackError).file).toBe("demo/sources.yml");
  return (error as PackError).message;
}

describe("source types", () => {
  it("names the known types when the type is unknown or missing", async () => {
    expect(await problem("    type: atom\n    url: https://example.org/feed\n")).toBe(
      'sources[0].type: must be one of "rss", "sec-filings", "stock-move"',
    );
    expect(await problem("    url: https://example.org/feed\n")).toBe('sources[0].type: must be one of "rss", "sec-filings", "stock-move"');
  });

  it("still requires the url of a feed", async () => {
    expect(await problem("    type: rss\n")).toBe("sources[0].url: must be a valid http or https URL");
  });
});

describe("sec-filings sources", () => {
  it("keeps the CIK as 10 digits, however it is written, and defaults the forms", async () => {
    for (const cik of ["0001108524", '"0001108524"', "1108524", '"1108524"']) {
      const pack = await load(`    type: sec-filings\n    cik: ${cik}\n`);

      expect(pack.sources[0]).toMatchObject({ type: "sec-filings", cik: "0001108524", forms: ["8-K", "10-Q", "10-K"] });
      expect(sourceAddress(pack.sources[0])).toBe("https://data.sec.gov/submissions/CIK0001108524.json");
    }
  });

  it("keeps the forms as written", async () => {
    const pack = await load(`    type: sec-filings\n    cik: 320193\n    forms: [8-K, 8-K/A, DEF 14A]\n`);

    expect(pack.sources[0]).toMatchObject({ cik: "0000320193", forms: ["8-K", "8-K/A", "DEF 14A"] });
  });

  it("rejects a missing or malformed CIK", async () => {
    const message = "sources[0].cik: must be a CIK: 1 to 10 digits, such as 0001108524";
    expect(await problem("    type: sec-filings\n")).toBe(message);
    for (const cik of ['"12345678901"', "abc", "0", "1.5", "-12", '""', "[1]"]) {
      expect(await problem(`    type: sec-filings\n    cik: ${cik}\n`)).toBe(message);
    }
  });

  it("rejects an empty list of forms, an empty form and a form listed twice", async () => {
    expect(await problem("    type: sec-filings\n    cik: 1\n    forms: []\n")).toBe(
      "sources[0].forms: must contain at least one form",
    );
    expect(await problem('    type: sec-filings\n    cik: 1\n    forms: ["8-K", " "]\n')).toBe(
      "sources[0].forms[1]: must not be empty",
    );
    expect(await problem("    type: sec-filings\n    cik: 1\n    forms: [8-K, 10-Q, 8-k]\n")).toBe(
      'sources[0].forms[2]: duplicate form "8-k"',
    );
  });

  it("rejects a url, since the address comes from the CIK", async () => {
    expect(await problem("    type: sec-filings\n    cik: 1\n    url: https://example.org/feed\n")).toBe(
      "sources[0].url: unknown field",
    );
  });

  it("rejects the fields of the sec-filings type on a feed", async () => {
    expect(await problem("    type: rss\n    url: https://example.org/feed\n    cik: 1\n")).toBe(
      "sources[0].cik: unknown field",
    );
  });
});

describe("stock-move sources", () => {
  it("takes a ticker and defaults the threshold to 5 %", async () => {
    const pack = await load("    type: stock-move\n    symbol: CRM\n");

    expect(pack.sources[0]).toMatchObject({ type: "stock-move", symbol: "CRM", threshold: 5 });
    expect(sourceAddress(pack.sources[0])).toBe("https://query1.finance.yahoo.com/v8/finance/chart/CRM?range=1mo&interval=1d");
  });

  it("accepts class shares and any threshold above 0 up to 50", async () => {
    for (const [symbol, threshold] of [["BRK-B", 0.5], ["BF.B", 50], ["X", 7]] as const) {
      const pack = await load(`    type: stock-move\n    symbol: ${symbol}\n    threshold: ${threshold}\n`);

      expect(pack.sources[0]).toMatchObject({ symbol, threshold });
    }
  });

  it("rejects a missing or malformed symbol", async () => {
    const message = "sources[0].symbol: must be a US ticker in capitals, such as CRM or BRK-B";
    expect(await problem("    type: stock-move\n")).toBe(message);
    for (const symbol of ["crm", "C RM", '"CRM US"', "-CRM", "BRK--B", "ABCDEFGHIJKLM", '"^GSPC"', "MC.PA."]) {
      expect(await problem(`    type: stock-move\n    symbol: ${symbol}\n`)).toBe(message);
    }
  });

  it("rejects a threshold that is not above 0 and at most 50", async () => {
    const message = "sources[0].threshold: must be a percentage, more than 0 and at most 50";
    for (const threshold of ["0", "-3", "50.5", '"5"', "5%"]) {
      expect(await problem(`    type: stock-move\n    symbol: CRM\n    threshold: ${threshold}\n`)).toBe(message);
    }
  });

  it("rejects a url, since the address comes from the symbol", async () => {
    expect(await problem("    type: stock-move\n    symbol: CRM\n    url: https://example.org/quote\n")).toBe(
      "sources[0].url: unknown field",
    );
  });
});
