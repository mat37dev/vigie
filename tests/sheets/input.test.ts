import { describe, expect, it } from "vitest";
import {
  CRITERIA,
  parseSheet,
  readSheetForm,
  type RawSheetInput,
  type SheetInput,
  sheetScore,
} from "@/sheets/input";

const AXES = ["components", "security"];

function valid(overrides: RawSheetInput = {}): RawSheetInput {
  return {
    summary: "Line one.\nLine two.\nLine three.",
    summaryLang: "en",
    authorIdentity: "on",
    evidence: "on",
    impact: "medium",
    impactNote: "Changes how components are built.",
    axis: "components",
    tags: ["lwc"],
    links: ["https://example.com/a"],
    ...overrides,
  };
}

function errorsOf(raw: RawSheetInput) {
  const result = parseSheet(raw, AXES);
  return result.ok ? {} : result.errors;
}

function sheetOf(raw: RawSheetInput): SheetInput {
  const result = parseSheet(raw, AXES);
  if (!result.ok) {
    throw new Error(`refused: ${JSON.stringify(result.errors)}`);
  }
  return result.sheet;
}

describe("parseSheet", () => {
  it("accepts a complete sheet", () => {
    expect(sheetOf(valid())).toEqual({
      summary: "Line one.\nLine two.\nLine three.",
      summaryLang: "en",
      authorIdentity: true,
      intention: false,
      freshness: false,
      evidence: true,
      crossChecked: false,
      relevance: false,
      impact: "medium",
      impactNote: "Changes how components are built.",
      axis: "components",
      tags: ["lwc"],
      links: ["https://example.com/a"],
    });
  });

  it("reports every wrong field at once, one code each", () => {
    expect(errorsOf({})).toEqual({
      summary: "required",
      summaryLang: "invalid",
      impact: "invalid",
      impactNote: "required",
      axis: "required",
    });
  });

  describe("summary", () => {
    it("is trimmed and its line endings are stored as \\n", () => {
      expect(sheetOf(valid({ summary: "  One\r\nTwo\rThree  " })).summary).toBe("One\nTwo\nThree");
    });

    it("is required, blank counts as empty", () => {
      expect(errorsOf(valid({ summary: " \n  " }))).toEqual({ summary: "required" });
    });

    it("takes 500 characters, not 501", () => {
      expect(sheetOf(valid({ summary: "a".repeat(500) })).summary).toHaveLength(500);
      expect(errorsOf(valid({ summary: "a".repeat(501) }))).toEqual({ summary: "too_long" });
      // Spaces around the text do not count.
      expect(sheetOf(valid({ summary: ` ${"a".repeat(500)} ` })).summary).toHaveLength(500);
    });

    it("takes three lines, not four", () => {
      expect(errorsOf(valid({ summary: "1\n2\n3\n4" }))).toEqual({ summary: "too_many_lines" });
      expect(errorsOf(valid({ summary: "1\r\n2\r\n3\r\n4" }))).toEqual({ summary: "too_many_lines" });
      // Trailing new lines are trimmed away, they do not add a line.
      expect(sheetOf(valid({ summary: "1\n2\n3\n\n" })).summary).toBe("1\n2\n3");
    });
  });

  it("the summary language is fr or en", () => {
    expect(sheetOf(valid({ summaryLang: "fr" })).summaryLang).toBe("fr");
    for (const bad of ["de", "EN", "", 1]) {
      expect(errorsOf(valid({ summaryLang: bad })), String(bad)).toEqual({ summaryLang: "invalid" });
    }
  });

  it("a criterion is met when its checkbox sent a value", () => {
    const all = Object.fromEntries(CRITERIA.map((criterion) => [criterion, "on"]));
    const sheet = sheetOf({ ...valid(), ...all });
    expect(CRITERIA.map((criterion) => sheet[criterion])).toEqual([true, true, true, true, true, true]);

    const none = Object.fromEntries(CRITERIA.map((criterion) => [criterion, undefined]));
    const empty = sheetOf({ ...valid(), ...none });
    expect(CRITERIA.map((criterion) => empty[criterion])).toEqual([false, false, false, false, false, false]);
  });

  it("the impact is low, medium or high", () => {
    for (const impact of ["low", "medium", "high"]) {
      expect(sheetOf(valid({ impact })).impact).toBe(impact);
    }
    expect(errorsOf(valid({ impact: "huge" }))).toEqual({ impact: "invalid" });
  });

  it("the impact note is trimmed, required, and 200 characters at most", () => {
    expect(sheetOf(valid({ impactNote: "  A sentence.  " })).impactNote).toBe("A sentence.");
    expect(errorsOf(valid({ impactNote: "   " }))).toEqual({ impactNote: "required" });
    expect(sheetOf(valid({ impactNote: "a".repeat(200) })).impactNote).toHaveLength(200);
    expect(errorsOf(valid({ impactNote: "a".repeat(201) }))).toEqual({ impactNote: "too_long" });
  });

  it("the axis must be one of the pack's axes", () => {
    expect(sheetOf(valid({ axis: "security" })).axis).toBe("security");
    expect(errorsOf(valid({ axis: "unknown" }))).toEqual({ axis: "unknown_axis" });
    expect(errorsOf(valid({ axis: "" }))).toEqual({ axis: "required" });
    expect(parseSheet(valid(), [])).toEqual({ ok: false, errors: { axis: "unknown_axis" } });
  });

  describe("tags", () => {
    it("are lowercased, deduplicated, and may be sent in one text field", () => {
      expect(sheetOf(valid({ tags: "LWC, security  lwc,,web-components" })).tags).toEqual([
        "lwc",
        "security",
        "web-components",
      ]);
      expect(sheetOf(valid({ tags: ["a", "A", " b "] })).tags).toEqual(["a", "b"]);
      expect(sheetOf(valid({ tags: [] })).tags).toEqual([]);
      expect(sheetOf(valid({ tags: undefined })).tags).toEqual([]);
    });

    it("must be slugs", () => {
      for (const bad of ["c#", "été", "-lwc", "a--b", "under_score"]) {
        expect(errorsOf(valid({ tags: [bad] })), bad).toEqual({ tags: "invalid" });
      }
      expect(errorsOf(valid({ tags: [42] }))).toEqual({ tags: "invalid" });
      expect(errorsOf(valid({ tags: ["a".repeat(41)] }))).toEqual({ tags: "too_long" });
    });

    it("are 10 at most, counted after deduplication", () => {
      const ten = Array.from({ length: 10 }, (_, index) => `tag-${index}`);
      expect(sheetOf(valid({ tags: [...ten, "tag-0"] })).tags).toEqual(ten);
      expect(errorsOf(valid({ tags: [...ten, "tag-10"] }))).toEqual({ tags: "too_many" });
    });
  });

  describe("links", () => {
    it("accept http and https, deduplicated, one per value or one per line", () => {
      expect(
        sheetOf(valid({ links: "https://a.example/x\nhttp://b.example \r\n https://a.example/x" })).links,
      ).toEqual(["https://a.example/x", "http://b.example"]);
    });

    it("refuse anything that is not http or https", () => {
      for (const bad of ["javascript:alert(1)", "ftp://example.com/file", "data:text/html,x", "not a url", "//example.com"]) {
        expect(errorsOf(valid({ links: [bad] })), bad).toEqual({ links: "unsafe" });
      }
      expect(errorsOf(valid({ links: [{}] }))).toEqual({ links: "unsafe" });
    });

    it("are 2048 characters each at most", () => {
      const base = "https://example.com/";
      const longest = base + "a".repeat(2048 - base.length);
      expect(sheetOf(valid({ links: [longest] })).links).toEqual([longest]);
      expect(errorsOf(valid({ links: [`${longest}a`] }))).toEqual({ links: "too_long" });
    });

    it("are 5 at most, counted after deduplication", () => {
      const five = Array.from({ length: 5 }, (_, index) => `https://example.com/${index}`);
      expect(sheetOf(valid({ links: [...five, five[0]] })).links).toEqual(five);
      expect(errorsOf(valid({ links: [...five, "https://example.com/5"] }))).toEqual({ links: "too_many" });
    });
  });

  it("keeps the first value of a repeated single field and ignores values that are not strings", () => {
    expect(sheetOf(valid({ axis: ["security", "components"] })).axis).toBe("security");
    expect(errorsOf(valid({ summary: { text: "x" } }))).toEqual({ summary: "required" });
  });
});

describe("sheetScore", () => {
  const none = Object.fromEntries(CRITERIA.map((criterion) => [criterion, false])) as Record<
    (typeof CRITERIA)[number],
    boolean
  >;

  it("counts the criteria met, from 0 to 6", () => {
    expect(sheetScore(none)).toBe(0);
    expect(sheetScore({ ...none, evidence: true, relevance: true })).toBe(2);
    expect(sheetScore(Object.fromEntries(CRITERIA.map((criterion) => [criterion, true])) as typeof none)).toBe(6);
  });

  it("reads the criteria of a parsed sheet", () => {
    expect(sheetScore(sheetOf(valid()))).toBe(2);
  });
});

describe("readSheetForm", () => {
  it("reads the fields of a form, repeated values included", () => {
    const form = new FormData();
    form.set("summary", "A summary");
    form.set("summaryLang", "fr");
    form.set("freshness", "on");
    form.set("impact", "high");
    form.set("impactNote", "Big.");
    form.set("axis", "security");
    form.append("tags", "one");
    form.append("tags", "two");
    form.append("links", "https://example.com/");

    expect(parseSheet(readSheetForm(form), AXES)).toEqual({
      ok: true,
      sheet: expect.objectContaining({
        summary: "A summary",
        summaryLang: "fr",
        freshness: true,
        authorIdentity: false,
        impact: "high",
        axis: "security",
        tags: ["one", "two"],
        links: ["https://example.com/"],
      }),
    });
  });
});
