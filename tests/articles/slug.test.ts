import { describe, expect, it } from "vitest";
import { ARTICLE_SLUG_MAX_LENGTH } from "@/articles/fields";
import { parseArticle, parseNewArticle } from "@/articles/input";
import { publicArticlePath, publicArticlesPath } from "@/articles/paths";
import { FALLBACK_SLUG, freeSlug, numberedSlug, parseArticleSlug, slugify } from "@/articles/slug";

describe("slugify", () => {
  it("makes lower-case words joined by single hyphens, without accents", () => {
    expect(slugify("Agentforce en production : ce qui change")).toBe("agentforce-en-production-ce-qui-change");
    expect(slugify("  Réglementation   & IA — l'été 2027 ! ")).toBe("reglementation-ia-l-ete-2027");
    expect(slugify("Œuvre, cœur et straße")).toBe("oeuvre-coeur-et-strasse");
    expect(slugify("Spring '27: LWC_v2")).toBe("spring-27-lwc-v2");
  });

  it("falls back to a fixed slug when the title has no letter or digit", () => {
    expect(slugify("!!! — ???")).toBe(FALLBACK_SLUG);
    expect(slugify("日本語")).toBe(FALLBACK_SLUG);
  });

  it("cuts a long title within the limit, never ending on a hyphen", () => {
    const slug = slugify(`${"a".repeat(ARTICLE_SLUG_MAX_LENGTH - 1)} b c`);

    expect(slug.length).toBeLessThanOrEqual(ARTICLE_SLUG_MAX_LENGTH);
    expect(slug.endsWith("-")).toBe(false);
    expect(parseArticleSlug(slug)).toBe(slug);
  });

  it("always gives a slug the rules accept", () => {
    for (const title of ["Hello", "  --x--  ", "Ça va ?", "a".repeat(300), "1-2-3"]) {
      expect(parseArticleSlug(slugify(title)), title).not.toBeNull();
    }
  });
});

describe("parseArticleSlug", () => {
  it("accepts the rules of the pack ids", () => {
    expect(parseArticleSlug("agentforce-2027")).toBe("agentforce-2027");
    expect(parseArticleSlug("a")).toBe("a");
  });

  it("refuses capitals, spaces, double, leading or trailing hyphens, other characters and long slugs", () => {
    for (const value of ["Agentforce", "two words", "a--b", "-a", "a-", "a_b", "été", "a/b", "../x", "", "a".repeat(ARTICLE_SLUG_MAX_LENGTH + 1), 12, null]) {
      expect(parseArticleSlug(value), String(value)).toBeNull();
    }
  });
});

describe("numbered slugs", () => {
  it("add a number, cut so the whole stays within the limit", () => {
    expect(numberedSlug("agentforce", 1)).toBe("agentforce");
    expect(numberedSlug("agentforce", 2)).toBe("agentforce-2");
    const long = `${"a".repeat(97)}-bc`;
    expect(numberedSlug(long, 12)).toBe(`${"a".repeat(97)}-12`);
    expect(numberedSlug(`${"a".repeat(98)}-b`, 3)).toBe(`${"a".repeat(98)}-3`);
    expect(numberedSlug(`${"a".repeat(97)}-b`, 10)).toBe(`${"a".repeat(97)}-10`);
  });

  it("take the first one free", () => {
    expect(freeSlug("x", new Set())).toBe("x");
    expect(freeSlug("x", new Set(["x", "x-2", "x-4"]))).toBe("x-3");
    expect(freeSlug("x", new Set(["x-2"]))).toBe("x");
  });
});

describe("parseArticle", () => {
  const raw = { title: " Agentforce in production ", slug: "agentforce", body: "Text\r\nmore", lang: "en", items: ["3", "2", "3"] };

  it("trims, keeps the typed slug and drops duplicate items", () => {
    expect(parseArticle(raw, true)).toEqual({
      ok: true,
      article: { title: "Agentforce in production", slug: { value: "agentforce", auto: false }, body: "Text\nmore", lang: "en", itemIds: [3, 2] },
    });
  });

  it("makes the slug from the title when the field is empty, and keeps the current one when the form sends none", () => {
    expect(parseArticle({ ...raw, slug: "  " }, false)).toMatchObject({ ok: true, article: { slug: { value: "agentforce-in-production", auto: true } } });
    expect(parseArticle({ ...raw, slug: undefined }, false)).toMatchObject({ ok: true, article: { slug: null } });
  });

  it("reports each refused field once", () => {
    expect(parseArticle({ title: "", slug: "Not A Slug", body: "", lang: "de", items: ["x"] }, true)).toEqual({
      ok: false,
      errors: { title: "required", slug: "invalid", body: "required", lang: "invalid", items: "invalid" },
    });
    expect(parseArticle({ ...raw, slug: "a".repeat(ARTICLE_SLUG_MAX_LENGTH + 1) }, false)).toEqual({ ok: false, errors: { slug: "too_long" } });
    expect(parseArticle({ ...raw, body: "x".repeat(60_001) }, false)).toEqual({ ok: false, errors: { body: "too_long" } });
    expect(parseArticle({ ...raw, items: Array.from({ length: 51 }, (_, i) => String(i + 1)) }, false)).toEqual({
      ok: false,
      errors: { items: "too_many" },
    });
  });

  it("lets a draft be saved without a text", () => {
    expect(parseArticle({ ...raw, body: "" }, false).ok).toBe(true);
  });
});

describe("parseNewArticle", () => {
  it("needs a title within the limit and a language", () => {
    expect(parseNewArticle({ title: " A ", lang: "fr" })).toEqual({ ok: true, article: { title: "A", lang: "fr" } });
    expect(parseNewArticle({ title: "", lang: "de" })).toEqual({ ok: false, errors: { title: "required", lang: "invalid" } });
    expect(parseNewArticle({ title: "x".repeat(201), lang: "en" })).toEqual({ ok: false, errors: { title: "too_long" } });
  });
});

describe("article paths", () => {
  it("name a public article by its pack and slug", () => {
    expect(publicArticlePath("fr", "salesforce", "agentforce")).toBe("/fr/packs/salesforce/articles/agentforce");
    expect(publicArticlesPath("en", "salesforce")).toBe("/en/packs/salesforce/articles");
    expect(publicArticlesPath("en", "salesforce", 3)).toBe("/en/packs/salesforce/articles?page=3");
  });
});
