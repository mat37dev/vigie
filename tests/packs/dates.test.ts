import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { loadPacks } from "@/packs/load";
import { keyDateDays, PackError } from "@/packs/schema";

const fixture = fileURLToPath(new URL("../fixtures/packs/dates", import.meta.url));
const packFile = path.join(fixture, "web-performance", "pack.yml");
const sourcesFile = path.join(fixture, "web-performance", "sources.yml");

/** The valid fixture's pack.yml without its `dates` block, to append the block a test needs. */
async function packWithoutDates(): Promise<string> {
  const content = await readFile(packFile, "utf8");
  return content.slice(0, content.indexOf("dates:"));
}

let dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true })));
  dirs = [];
});

/** Loads a copy of the fixture whose `dates` block is `block`, and returns the error message, as `packs:validate` prints it. */
async function messageFor(block: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "vigie-dates-"));
  dirs.push(dir);
  await mkdir(path.join(dir, "web-performance"));
  await writeFile(path.join(dir, "web-performance", "pack.yml"), `${await packWithoutDates()}dates:\n${block}`);
  await writeFile(path.join(dir, "web-performance", "sources.yml"), await readFile(sourcesFile, "utf8"));
  const error = await loadPacks(dir).then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(PackError);
  expect((error as PackError).file).toBe("web-performance/pack.yml");
  return `${(error as PackError).file}: ${(error as PackError).message}`;
}

const label = "    label: { fr: Sortie, en: Release }\n";

describe("key dates in pack.yml", () => {
  it("loads one-day and several-day dates, kept as written", async () => {
    const [pack] = await loadPacks(fixture);

    expect(pack.config.dates).toEqual([
      {
        id: "chrome-release",
        date: "2027-01-12",
        label: { fr: "Sortie de Chrome 145", en: "Chrome 145 release" },
        link: "https://chromestatus.example.org/roadmap",
        axis: "metrics",
      },
      {
        id: "perf-conf",
        start: "2027-06-02",
        end: "2027-06-04",
        label: { fr: "Conférence performance web", en: "Web performance conference" },
      },
    ]);
  });

  it("leaves dates out of a pack that has none", async () => {
    const [pack] = await loadPacks(fileURLToPath(new URL("../fixtures/packs/valid", import.meta.url)));

    expect(pack.config.dates).toBeUndefined();
  });

  it("accepts an end on the same day as the start", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "vigie-dates-"));
    dirs.push(dir);
    await mkdir(path.join(dir, "web-performance"));
    const block = `  - id: one-day\n    start: 2027-03-01\n    end: 2027-03-01\n${label}`;
    await writeFile(path.join(dir, "web-performance", "pack.yml"), `${await packWithoutDates()}dates:\n${block}`);
    await writeFile(path.join(dir, "web-performance", "sources.yml"), await readFile(sourcesFile, "utf8"));

    const [pack] = await loadPacks(dir);

    expect(pack.config.dates?.map(keyDateDays)).toEqual([{ start: "2027-03-01", end: "2027-03-01" }]);
  });

  it.each([
    ["a date in another format", `  - id: x\n    date: 12/01/2027\n${label}`, "dates[0].date: must be a date written YYYY-MM-DD"],
    ["a day that does not exist", `  - id: x\n    date: 2027-02-30\n${label}`, "dates[0].date: is not a real date"],
    ["no date at all", `  - id: x\n${label}`, "dates[0].date: a date, or start and end, is required"],
    [
      "a date and a range together",
      `  - id: x\n    date: 2027-01-12\n    start: 2027-01-12\n    end: 2027-01-13\n${label}`,
      "dates[0].date: use either date, or start and end, not both",
    ],
    ["a start without an end", `  - id: x\n    start: 2027-01-12\n${label}`, "dates[0].end: is required with start"],
    ["an end without a start", `  - id: x\n    end: 2027-01-12\n${label}`, "dates[0].start: is required with end"],
    [
      "an end before the start",
      `  - id: x\n    start: 2027-06-04\n    end: 2027-06-02\n${label}`,
      "dates[0].end: must be on or after start (2027-06-04)",
    ],
    [
      "a duplicate id",
      `  - id: x\n    date: 2027-01-12\n${label}  - id: x\n    date: 2027-01-13\n${label}`,
      'dates[1].id: duplicate date id "x"',
    ],
    ["an id that is not a slug", `  - id: Chrome 145\n    date: 2027-01-12\n${label}`, "dates[0].id: must be lowercase"],
    ["a missing English label", `  - id: x\n    date: 2027-01-12\n    label: { fr: Sortie }\n`, "dates[0].label.en:"],
    [
      "a link that is not http or https",
      `  - id: x\n    date: 2027-01-12\n${label}    link: ftp://example.org/file\n`,
      "dates[0].link: must be a valid http or https URL",
    ],
    [
      "an axis the pack does not have",
      `  - id: x\n    date: 2027-01-12\n${label}    axis: design\n`,
      'dates[0].axis: unknown axis "design", must be one of the pack axes',
    ],
    ["an unknown field", `  - id: x\n    date: 2027-01-12\n${label}    time: "10:00"\n`, "dates[0].time: unknown field"],
  ])("rejects %s", async (_case, block, expected) => {
    expect(await messageFor(block)).toContain(`web-performance/pack.yml: ${expected}`);
  });
});

describe("keyDateDays", () => {
  it("reads a one-day date as the same first and last day", () => {
    expect(keyDateDays({ id: "a", date: "2027-01-12", label: { fr: "a", en: "a" } })).toEqual({
      start: "2027-01-12",
      end: "2027-01-12",
    });
  });

  it("reads a range as its start and end", () => {
    expect(keyDateDays({ id: "a", start: "2027-06-02", end: "2027-06-04", label: { fr: "a", en: "a" } })).toEqual({
      start: "2027-06-02",
      end: "2027-06-04",
    });
  });
});
