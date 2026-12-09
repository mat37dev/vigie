import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CRITERIA, SHEET_ERROR_CODES, TEXT_FIELDS } from "@/sheets/fields";
import { emptySheetForm, sheetErrorMessage, sheetFormFromData, sheetFormFromSheet } from "@/sheets/form";
import { parseSheet, readSheetForm, type SheetInput } from "@/sheets/input";

type Tree = { [key: string]: string | Tree };

function sheetMessages(locale: string): Tree {
  const all = JSON.parse(readFileSync(join(process.cwd(), "messages", `${locale}.json`), "utf8")) as Tree;
  return all.Sheet as Tree;
}

function lookup(tree: Tree, key: string): string | undefined {
  let node: string | Tree | undefined = tree;
  for (const part of key.split(".")) {
    node = typeof node === "object" ? node[part] : undefined;
  }
  return typeof node === "string" ? node : undefined;
}

const SHEET: SheetInput = {
  summary: "Line one.\nLine two.",
  summaryLang: "en",
  authorIdentity: true,
  intention: false,
  freshness: true,
  evidence: true,
  crossChecked: false,
  relevance: true,
  impact: "high",
  impactNote: "Changes how components are built.",
  axis: "components",
  tags: ["lwc", "release-notes"],
  links: ["https://example.com/a", "https://example.com/b"],
};

describe("sheetErrorMessage", () => {
  it("gives every field and every error code a message in both languages", () => {
    for (const locale of ["fr", "en"]) {
      const messages = sheetMessages(locale);
      for (const field of TEXT_FIELDS) {
        for (const code of SHEET_ERROR_CODES) {
          const { key, values } = sheetErrorMessage(field, code);
          const text = lookup(messages, key);
          const where = `${locale}:${field}:${code} -> ${key}`;

          expect(text, where).toBeTypeOf("string");
          // A message quotes the limit exactly when the mapping provides one.
          expect(text?.includes("{max}"), where).toBe(values?.max !== undefined);
        }
      }
    }
  });

  it("has a message of its own for each code a field can get", () => {
    const expected: Record<string, string[]> = {
      summary: ["required", "too_long", "too_many_lines"],
      summaryLang: ["invalid"],
      impact: ["invalid"],
      impactNote: ["required", "too_long"],
      axis: ["required", "unknown_axis"],
      tags: ["invalid", "too_long", "too_many"],
      links: ["unsafe", "too_long", "too_many"],
    };
    for (const [field, codes] of Object.entries(expected)) {
      for (const code of codes) {
        expect(sheetErrorMessage(field as never, code as never).key).toBe(`errors.${field}.${code}`);
      }
    }
    expect(sheetErrorMessage("impact", "too_long").key).toBe("errors.generic.too_long");
  });

  it("quotes the limits of the validation", () => {
    expect(sheetErrorMessage("summary", "too_long").values).toEqual({ max: 500 });
    expect(sheetErrorMessage("summary", "too_many_lines").values).toEqual({ max: 3 });
    expect(sheetErrorMessage("impactNote", "too_long").values).toEqual({ max: 200 });
    expect(sheetErrorMessage("tags", "too_many").values).toEqual({ max: 10 });
    expect(sheetErrorMessage("links", "too_many").values).toEqual({ max: 5 });
  });

  it("matches the codes the validation really returns", () => {
    const result = parseSheet(
      { summary: "", summaryLang: "de", impact: "", impactNote: "", axis: "other", tags: "Été", links: "ftp://x" },
      ["components"],
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      for (const [field, code] of Object.entries(result.errors)) {
        expect(sheetErrorMessage(field as never, code).key).toBe(`errors.${field}.${code}`);
      }
    }
  });
});

describe("sheet form values", () => {
  it("an empty form ticks nothing and takes the given summary language", () => {
    const values = emptySheetForm("fr");

    expect(values.summaryLang).toBe("fr");
    expect(values.summary).toBe("");
    expect(values.impact).toBe("");
    for (const criterion of CRITERIA) {
      expect(values[criterion]).toBe(false);
    }
  });

  it("fills the form from a stored sheet: tags with commas, one link per line", () => {
    const values = sheetFormFromSheet(SHEET);

    expect(values.tags).toBe("lwc, release-notes");
    expect(values.links).toBe("https://example.com/a\nhttps://example.com/b");
    expect(values.authorIdentity).toBe(true);
    expect(values.intention).toBe(false);
    expect(values.axis).toBe("components");
  });

  it("a stored sheet shown in the form and submitted again gives the same sheet", () => {
    const values = sheetFormFromSheet(SHEET);
    const formData = new FormData();
    for (const [name, value] of Object.entries(values)) {
      if (typeof value === "string") {
        formData.set(name, value);
      } else if (value) {
        formData.set(name, "on");
      }
    }

    expect(parseSheet(readSheetForm(formData), ["components"])).toEqual({ ok: true, sheet: SHEET });
    expect(sheetFormFromData(formData)).toEqual(values);
  });

  it("sends back what was typed, as typed, and ignores files", () => {
    const formData = new FormData();
    formData.set("summary", "  Typed\r\nwith spaces  ");
    formData.set("tags", "Not A Slug, été");
    formData.set("links", "javascript:alert(1)");
    formData.set("evidence", "on");
    formData.set("axis", new Blob(["x"]));

    const values = sheetFormFromData(formData);

    expect(values.summary).toBe("  Typed\r\nwith spaces  ");
    expect(values.tags).toBe("Not A Slug, été");
    expect(values.links).toBe("javascript:alert(1)");
    expect(values.evidence).toBe(true);
    expect(values.freshness).toBe(false);
    expect(values.axis).toBe("");
    expect(values.impact).toBe("");
  });
});
