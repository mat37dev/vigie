import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextIntlClientProvider } from "next-intl";
import { type ComponentProps, createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ArticleForm, type ArticleFormProps } from "@/components/article-form";
import { searchCandidates } from "@/components/cited-items-field";
import { MarkdownText } from "@/components/markdown-text";
import { PublicCitations } from "@/components/public-citations";
import { PublicCitedItems } from "@/components/public-cited-items";
import { markdownToText, shorten } from "@/public/plain-text";

// The server actions need a request; the forms only pass them to React.
vi.mock("@/app/[locale]/app/articles/actions", () => ({ saveArticle: async () => null, createArticle: async () => null }));

const messages = JSON.parse(readFileSync(join(process.cwd(), "messages", "en.json"), "utf8"));

const withIntl = (element: ReactElement) =>
  renderToStaticMarkup(
    createElement(NextIntlClientProvider, { locale: "en", messages } as ComponentProps<typeof NextIntlClientProvider>, element),
  );

function renderForm(overrides: Partial<ArticleFormProps> = {}): string {
  const props: ArticleFormProps = {
    memberId: "ada",
    locale: "en",
    articleId: 4,
    published: false,
    addressPrefix: "/en/packs/salesforce/articles/",
    initial: { title: "Agentforce in production", slug: "agentforce-in-production", body: "## Why", lang: "en", items: ["12"] },
    items: [{ id: "12", title: "Release notes", axis: "Platform", retained: true }],
    candidates: [
      { id: "12", title: "Release notes", axis: "Platform" },
      { id: "13", title: "Agents <beta>", axis: "AI" },
    ],
    ...overrides,
  };
  return withIntl(createElement(ArticleForm, props));
}

describe("ArticleForm", () => {
  it("labels every control, the search included", () => {
    const markup = renderForm();
    const ids = [...markup.matchAll(/<(?:input|textarea)(?![^>]*type="hidden")[^>]*\bid="([^"]+)"/g)].map((m) => m[1]);

    expect(ids).toEqual(["article-title", "article-slug", "article-lang-fr", "article-lang-en", "article-body", "article-items-search"]);
    for (const id of ids) {
      const labelled = markup.includes(`for="${id}"`) || new RegExp(`<label[^>]*>(?:(?!</label>).)*id="${id}"`).test(markup);
      expect(labelled, id).toBe(true);
    }
  });

  it("sends the cited items and offers the other retained items to cite, escaped", () => {
    const markup = renderForm();

    expect([...markup.matchAll(/name="items" value="(\d+)"/g)].map((m) => m[1])).toEqual(["12"]);
    expect(markup).toContain('data-candidate="13"');
    expect(markup).not.toContain('data-candidate="12"');
    expect(markup).toContain("Agents &lt;beta&gt;");
    expect(markup).toContain('aria-label="Cite: Agents &lt;beta&gt;"');
  });

  it("renders the live region of the local draft empty, before the first field, and says how to save", () => {
    const markup = renderForm();

    expect(markup.indexOf('role="status" tabindex="-1"></div>')).toBeGreaterThan(-1);
    expect(markup.indexOf('role="status" tabindex="-1"></div>')).toBeLessThan(markup.indexOf('name="title"'));
    expect(markup).not.toContain("Restore the draft");
    expect(markup).toContain("Ctrl+S (Cmd+S on a Mac) saves without publishing.");
  });

  it("lets a draft change its address and publish, the main action", () => {
    const markup = renderForm();

    expect(markup).toMatch(/id="article-slug"[^>]*value="agentforce-in-production"|value="agentforce-in-production"[^>]*id="article-slug"/);
    expect(markup).toContain("/en/packs/salesforce/articles/");
    expect(markup).toMatch(/value="publish" disabled="" class="[^"]*bg-signal[^"]*" name="intent">Publish/);
    expect(markup).toContain("6 / 60,000 characters");
  });

  it("shows the address of a published article without sending it, and saves a correction", () => {
    const markup = renderForm({ published: true });

    expect(markup).not.toContain('name="slug"');
    expect(markup).toMatch(/data-slug[^>]*>\/en\/packs\/salesforce\/articles\/<strong>agentforce-in-production<\/strong>/);
    expect(markup).toContain("Save the correction");
    expect(markup).not.toContain('value="publish"');
  });
});

describe("searchCandidates", () => {
  const candidates = [
    { id: "1", title: "Règles de sécurité Spring '27", axis: null },
    { id: "2", title: "Agentforce release notes", axis: null },
    { id: "3", title: "Security rules for agents", axis: null },
    ...Array.from({ length: 10 }, (_, i) => ({ id: String(10 + i), title: `Post ${i}`, axis: null })),
  ];

  it("finds every word of the query, whatever the case and the accents", () => {
    expect(searchCandidates(candidates, "regles SECURITE", []).map((item) => item.id)).toEqual(["1"]);
    expect(searchCandidates(candidates, "  agent  ", []).map((item) => item.id)).toEqual(["2", "3"]);
    expect(searchCandidates(candidates, "nothing like it", [])).toEqual([]);
  });

  it("leaves out the items already cited and shows eight at most, in their order", () => {
    expect(searchCandidates(candidates, "agent", ["2"]).map((item) => item.id)).toEqual(["3"]);
    expect(searchCandidates(candidates, "", []).map((item) => item.id)).toEqual(["1", "2", "3", "10", "11", "12", "13", "14"]);
  });
});

describe("the public article text", () => {
  // The same renderer as the digests: see tests/digests/markdown.test.ts for the rules one by one.
  it("drops scripts, raw HTML, images and unsafe links from a long article", () => {
    const body = [
      "# Agentforce in production",
      "Intro with <script>alert(1)</script> and <b onclick=\"steal()\">bold</b>.",
      "<iframe src=\"https://evil.example\"></iframe>",
      "![pixel](https://evil.example/p.png) [bad](javascript:alert(1)) [good](https://example.org/a)",
      "x".repeat(50_000),
    ].join("\n\n");
    const html = renderToStaticMarkup(createElement(MarkdownText, { body, lang: "fr" }));

    expect(html).not.toMatch(/<script|<iframe|<img|onclick|javascript:|<h1/);
    expect(html).toContain('<a href="https://example.org/a" rel="noopener noreferrer"');
    expect(html).toContain('lang="fr"');
  });
});

describe("PublicCitedItems", () => {
  it("links each item to its public page, with its summary as text and a badge in another language", () => {
    const html = renderToStaticMarkup(
      createElement(PublicCitedItems, {
        locale: "fr",
        packId: "salesforce",
        items: [{ id: 7, title: "A <b>title</b>", axis: "ai", summary: "In English.", summaryLang: "en" }],
        heading: "Infos citées",
        countLabel: "1 info",
        axisName: () => "IA",
        summaryLangLabel: () => "Résumé en anglais",
      }),
    );

    expect(html).toContain('href="/fr/items/7"');
    expect(html).toContain("A &lt;b&gt;title&lt;/b&gt;");
    expect(html).toContain('href="/fr/packs/salesforce/selection?axis=ai"');
    expect(html).toContain("Résumé en anglais");
  });
});

describe("PublicCitations", () => {
  it("lists what cites the item, and nothing at all when nothing does", () => {
    const html = renderToStaticMarkup(
      createElement(PublicCitations, {
        heading: "Cited in",
        citations: [
          {
            key: "a",
            href: "/en/packs/salesforce/articles/agentforce",
            title: "Agentforce <in> production",
            lang: "fr",
            kindLabel: "Article",
            dateLabel: "Dec 9, 2026",
            langBadge: { code: "FR", label: "Article in French" },
          },
        ],
      }),
    );

    expect(html).toContain('href="/en/packs/salesforce/articles/agentforce"');
    expect(html).toContain("Agentforce &lt;in&gt; production");
    expect(html).toContain("Article in French");
    expect(renderToStaticMarkup(createElement(PublicCitations, { heading: "Cited in", citations: [] }))).toBe("");
  });
});

describe("markdownToText", () => {
  it("keeps the words and drops the marks, raw HTML, code and link addresses", () => {
    expect(
      markdownToText(
        "## Heading\n\n- **Bold** and *em* [a link](https://example.org)\n> quote\n\n```\nconst x = 1;\n```\n\n<b>raw</b> \\*not em\\* snake_case _em_\n\n---\n1. one",
      ),
    ).toBe("Heading Bold and em a link quote raw *not em* snake_case em one");
  });

  it("drops an HTML block whole and a link address holding parentheses", () => {
    expect(markdownToText("Before\n\n<script>alert('x')</script>\n\nA [trap](javascript:alert(1)) and [b](https://e.example/a_(b)) after.")).toBe(
      "Before A trap and b after.",
    );
  });

  it("cuts at the end of a word with an ellipsis", () => {
    expect(shorten("short", 10)).toBe("short");
    expect(shorten("one two three four five", 14)).toBe("one two three…");
    expect(shorten("one two three four five", 14).length).toBeLessThanOrEqual(14);
  });
});
