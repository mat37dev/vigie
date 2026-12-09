import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MANUAL_ERROR_CODES, MANUAL_FIELDS } from "@/manual/fields";
import { emptyManualForm, manualErrorMessage } from "@/manual/form";
import { manualFormFromData, parseManualItem, parseManualUrl, readManualForm, type RawManualInput } from "@/manual/input";

const PACKS = [
  { id: "sf", axes: ["components", "flows"] },
  { id: "web", axes: ["css"] },
];

const VALID: RawManualInput = {
  url: "https://www.linkedin.com/posts/someone_lwc-activity-1",
  title: "A post about LWC",
  sourceLabel: "LinkedIn",
  lang: "fr",
  pack: "sf",
  axis: "",
};

function errorsOf(raw: RawManualInput) {
  const result = parseManualItem(raw, PACKS);
  if (result.ok) throw new Error("expected a refusal");
  return result.errors;
}

describe("parseManualItem", () => {
  it("accepts a complete item, with no axis", () => {
    expect(parseManualItem(VALID, PACKS)).toEqual({
      ok: true,
      item: {
        url: VALID.url,
        title: "A post about LWC",
        sourceLabel: "LinkedIn",
        lang: "fr",
        pack: "sf",
        axis: null,
      },
    });
  });

  it("keeps an axis of the chosen pack", () => {
    const result = parseManualItem({ ...VALID, axis: "flows" }, PACKS);
    expect(result.ok && result.item.axis).toBe("flows");
  });

  it("refuses an axis of another pack, or an unknown one", () => {
    expect(errorsOf({ ...VALID, axis: "css" })).toEqual({ axis: "unknown_axis" });
    expect(errorsOf({ ...VALID, axis: "nope" })).toEqual({ axis: "unknown_axis" });
  });

  it("reports every missing required field, and only those", () => {
    expect(errorsOf({})).toEqual({
      url: "required",
      title: "required",
      sourceLabel: "required",
      lang: "invalid",
      pack: "invalid",
    });
  });

  it("treats blank values as missing", () => {
    expect(errorsOf({ ...VALID, url: "  ", title: " \n ", sourceLabel: "\t" })).toEqual({
      url: "required",
      title: "required",
      sourceLabel: "required",
    });
  });

  it("only accepts http and https links", () => {
    for (const url of ["javascript:alert(1)", "ftp://example.com/a", "mailto:a@example.com", "example.com/a", "data:text/html,x"]) {
      expect(errorsOf({ ...VALID, url }), url).toEqual({ url: "unsafe" });
    }
    expect(parseManualItem({ ...VALID, url: "http://example.com/a" }, PACKS).ok).toBe(true);
  });

  it("limits the link to 2048 characters", () => {
    const base = "https://example.com/";
    expect(parseManualItem({ ...VALID, url: base + "a".repeat(2048 - base.length) }, PACKS).ok).toBe(true);
    expect(errorsOf({ ...VALID, url: base + "a".repeat(2049 - base.length) })).toEqual({ url: "too_long" });
  });

  it("trims the link", () => {
    const result = parseManualItem({ ...VALID, url: "  https://example.com/a  " }, PACKS);
    expect(result.ok && result.item.url).toBe("https://example.com/a");
  });

  it("cleans the title like the collector: tags dropped, entities decoded, white space collapsed", () => {
    const result = parseManualItem({ ...VALID, title: "  <b>AT&amp;T</b>   et\nl&rsquo;agent  " }, PACKS);
    expect(result.ok && result.item.title).toBe("AT&T et l’agent");
  });

  it("refuses a title that is only markup", () => {
    expect(errorsOf({ ...VALID, title: "<br/><img src=x>" })).toEqual({ title: "required" });
  });

  it("limits the cleaned title to 300 characters", () => {
    expect(parseManualItem({ ...VALID, title: "a".repeat(300) }, PACKS).ok).toBe(true);
    expect(errorsOf({ ...VALID, title: "a".repeat(301) })).toEqual({ title: "too_long" });
    // Markup does not count.
    expect(parseManualItem({ ...VALID, title: `<em>${"a".repeat(300)}</em>` }, PACKS).ok).toBe(true);
  });

  it("collapses the source name and limits it to 100 characters", () => {
    const result = parseManualItem({ ...VALID, sourceLabel: "  Linked\n In  " }, PACKS);
    expect(result.ok && result.item.sourceLabel).toBe("Linked In");
    expect(parseManualItem({ ...VALID, sourceLabel: "s".repeat(100) }, PACKS).ok).toBe(true);
    expect(errorsOf({ ...VALID, sourceLabel: "s".repeat(101) })).toEqual({ sourceLabel: "too_long" });
  });

  it("only accepts French or English", () => {
    expect(errorsOf({ ...VALID, lang: "de" })).toEqual({ lang: "invalid" });
    expect(parseManualItem({ ...VALID, lang: "en" }, PACKS).ok).toBe(true);
  });

  it("refuses an unknown pack and does not check the axis against it", () => {
    expect(errorsOf({ ...VALID, pack: "nope", axis: "components" })).toEqual({ pack: "invalid" });
  });

  it("takes the first value of a repeated field and ignores values that are not strings", () => {
    const result = parseManualItem({ ...VALID, pack: ["web", "sf"], axis: ["css"] }, PACKS);
    expect(result.ok && result.item).toMatchObject({ pack: "web", axis: "css" });
    expect(errorsOf({ ...VALID, title: 42 as unknown as string })).toEqual({ title: "required" });
  });
});

describe("parseManualUrl", () => {
  it("validates the link alone", () => {
    expect(parseManualUrl(" https://example.com/a ")).toEqual({ ok: true, url: "https://example.com/a" });
    expect(parseManualUrl("")).toEqual({ ok: false, code: "required" });
    expect(parseManualUrl("javascript:alert(1)")).toEqual({ ok: false, code: "unsafe" });
    expect(parseManualUrl(undefined)).toEqual({ ok: false, code: "required" });
  });
});

describe("readManualForm and manualFormFromData", () => {
  it("read every field of a submitted form, and give empty text for a missing one", () => {
    const data = new FormData();
    data.set("url", "https://example.com/a");
    data.set("title", "T");
    data.set("pack", "sf");
    expect(readManualForm(data)).toEqual({
      url: "https://example.com/a",
      title: "T",
      sourceLabel: undefined,
      lang: undefined,
      pack: "sf",
      axis: undefined,
    });
    expect(manualFormFromData(data)).toEqual({ url: "https://example.com/a", title: "T", sourceLabel: "", lang: "", pack: "sf", axis: "" });
  });

  it("an empty form starts on the pack and the interface language", () => {
    expect(emptyManualForm("sf", "en")).toEqual({ url: "", title: "", sourceLabel: "", lang: "en", pack: "sf", axis: "" });
  });
});

type Tree = { [key: string]: string | Tree };

function addMessages(locale: string): Tree {
  const all = JSON.parse(readFileSync(join(process.cwd(), "messages", `${locale}.json`), "utf8")) as Tree;
  return all.Add as Tree;
}

function lookup(tree: Tree, key: string): string | undefined {
  let node: string | Tree | undefined = tree;
  for (const part of key.split(".")) {
    node = typeof node === "object" ? node[part] : undefined;
  }
  return typeof node === "string" ? node : undefined;
}

describe("manualErrorMessage", () => {
  it("gives every field and every error code a message in both languages", () => {
    for (const locale of ["fr", "en"]) {
      const messages = addMessages(locale);
      for (const field of MANUAL_FIELDS) {
        for (const code of MANUAL_ERROR_CODES) {
          const { key, values } = manualErrorMessage(field, code);
          const text = lookup(messages, key);
          const where = `${locale}:${field}:${code} -> ${key}`;
          expect(text, where).toBeTypeOf("string");
          expect(text?.includes("{max}"), where).toBe(values?.max !== undefined);
        }
      }
    }
  });

  it("quotes the limits", () => {
    expect(manualErrorMessage("url", "too_long")).toEqual({ key: "errors.url.too_long", values: { max: 2048 } });
    expect(manualErrorMessage("title", "too_long")).toEqual({ key: "errors.title.too_long", values: { max: 300 } });
    expect(manualErrorMessage("sourceLabel", "too_long")).toEqual({ key: "errors.sourceLabel.too_long", values: { max: 100 } });
    expect(manualErrorMessage("lang", "too_long")).toEqual({ key: "errors.generic.too_long" });
  });

  it("has a duplicate message for every item state", () => {
    for (const locale of ["fr", "en"]) {
      for (const state of ["new", "retained", "discarded", "filtered"]) {
        expect(lookup(addMessages(locale), `duplicate.${state}`), `${locale}:${state}`).toBeTypeOf("string");
      }
    }
  });
});
