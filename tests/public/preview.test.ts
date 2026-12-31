import { afterEach, describe, expect, it, vi } from "vitest";
import { packPreview, PREVIEW_SIZE, previewAlt, publicationPreview, publicPreviewPath } from "@/public/preview";
import { drawable, drawPreview, titleLines, titleSize } from "@/public/preview-image";
import { makePack } from "../helpers/packs";

afterEach(() => vi.restoreAllMocks());

/** The width and height a PNG file announces. */
function pngSize(png: Uint8Array): { width: number; height: number } {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  expect([...png.subarray(1, 4)]).toEqual([..."PNG"].map((letter) => letter.charCodeAt(0)));
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

const pack = { ...makePack("crm", []).config, name: { fr: "Relation client", en: "Customer relations" } };

describe("the texts of a preview image", () => {
  it("are the name and the question of a pack, in the language of the address", () => {
    const asked = { ...pack, question: { fr: "Où investir ?", en: "Where to invest?" } };

    expect(packPreview(asked, "fr")).toEqual({ title: "Relation client", text: "Où investir ?" });
    expect(packPreview(asked, "en")).toEqual({ title: "Customer relations", text: "Where to invest?" });
    expect(packPreview(pack, "en").text).toBe("A pack");
  });

  it("are the title, the kind and the pack of an article or a digest, and nothing else of it", () => {
    const article = { title: "L'IA en production", body: "The text.", pack: { id: "crm", config: pack } };

    expect(publicationPreview(article, "Article", "fr")).toEqual({
      name: "Relation client",
      label: "Article",
      title: "L'IA en production",
    });
  });

  it("make the alternative text, in the order they are read", () => {
    expect(previewAlt({ name: "Salesforce", label: "Article", title: "Agents 🚀" })).toBe("Vigie · Salesforce · Article · Agents 🚀");
    expect(previewAlt({ title: "Salesforce", text: "Where to\ninvest?" })).toBe("Vigie · Salesforce · Where to invest?");
  });
});

describe("publicPreviewPath", () => {
  it("is a file under the address of the page, which the proxy leaves alone, without the query of a view", () => {
    expect(publicPreviewPath("/fr")).toBe("/fr/preview.png");
    expect(publicPreviewPath("/en/packs/crm/articles/first")).toBe("/en/packs/crm/articles/first/preview.png");
  });
});

describe("drawable", () => {
  it("keeps the accents, apostrophes, quotes and dashes of both languages", () => {
    const text = "L’été à Noël : « cœur », “quotes” – 100 % ÇA, l'œuvre… 20 €";
    expect(drawable(text)).toBe(text);
  });

  it("composes letters typed as a letter and its accent", () => {
    expect(drawable("e\u0301te\u0301")).toBe("été");
  });

  it("turns the narrow spaces of French into plain no-break ones, and line breaks into spaces", () => {
    expect(drawable("Quoi\u202f? Un\u2009!\nDeux")).toBe("Quoi\u00a0? Un\u00a0! Deux");
  });

  it("drops what the fonts do not have, emoji and other scripts, without leaving a gap", () => {
    expect(drawable("🚀 Agents 👩‍💻 en 日本 production ✅")).toBe("Agents en production");
    expect(drawable("日本語")).toBe("");
  });
});

describe("titleSize", () => {
  it("gets smaller as the title gets longer", () => {
    const sizes = [10, 60, 110, 200].map((length) => titleSize("a".repeat(length)));
    expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
    expect(new Set(sizes).size).toBe(4);
  });
});

describe("titleLines", () => {
  it("leaves room for the text under a title, whatever its size, so it never reaches the wordmark", () => {
    for (const length of [10, 25, 60, 110, 200]) {
      const size = titleSize("a".repeat(length));
      expect(titleLines(size, true)).toBeGreaterThan(0);
      expect(titleLines(size, true) * size * 1.08).toBeLessThanOrEqual(230);
      expect(titleLines(size, false) * size * 1.08).toBeLessThanOrEqual(360);
    }
    // Two lines for the title of the home page, in both languages.
    expect(titleLines(titleSize("An open-source tech watch"), true)).toBe(2);
  });
});

describe("drawPreview", () => {
  it("draws a PNG of the announced size, light enough for every preview robot", async () => {
    const png = await drawPreview({ name: "Salesforce", label: "Article", title: "L'été des agents : bilan" });

    expect(pngSize(png)).toEqual(PREVIEW_SIZE);
    expect(png.byteLength).toBeLessThan(300_000);
  });

  it("downloads nothing, whatever the text: every character it draws is in the fonts of the repository", async () => {
    const fetched = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("no network"));
    const codes = Array.from({ length: 0x3000 - 0x20 }, (_, index) => String.fromCharCode(index + 0x20));
    const kept = codes.filter((character) => drawable(`a${character}a`).length === 3);
    expect(kept.length).toBeGreaterThan(300);

    for (let start = 0; start < kept.length; start += 60) {
      const some = kept.slice(start, start + 60).join(" ");
      await drawPreview({ name: some, label: some, title: some, text: some });
    }
    await drawPreview({ title: "🚀 日本語 ✅ ❤️ 1️⃣" });

    expect(fetched).not.toHaveBeenCalled();
  });

  it("draws a title of 200 characters, one without spaces, and one with nothing to draw", async () => {
    for (const title of ["mot ".repeat(50), "W".repeat(200), "日本語"]) {
      expect(pngSize(await drawPreview({ name: "Salesforce", label: "Article", title }))).toEqual(PREVIEW_SIZE);
    }
  });
});
