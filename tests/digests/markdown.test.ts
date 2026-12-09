import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MarkdownText, markdownLinkUrl } from "@/components/markdown-text";
import { parseDigestSlug, publicDigestPath, publicDigestsPath } from "@/digests/paths";

const render = (body: string) => renderToStaticMarkup(createElement(MarkdownText, { body, lang: "en" }));

describe("MarkdownText", () => {
  it("renders headings, lists, emphasis and http(s) links, with rel noopener", () => {
    const html = render("## Platform\n\n- **New** [release notes](https://example.org/notes?a=1&b=2)\n- *second*");

    expect(html).toContain(">Platform</h2>");
    expect(html).toContain("<strong>New</strong>");
    expect(html).toContain('<a href="https://example.org/notes?a=1&amp;b=2" rel="noopener noreferrer"');
    expect(html).toContain("<em>second</em>");
    expect(html).toContain('lang="en"');
  });

  it("drops a script block whole, and the tags of an inline one, whose content is left as plain text", () => {
    const html = render("Before\n\n<script>alert(1)</script>\n\nAfter <script>alert(2)</script>");

    expect(html).not.toContain("<script");
    expect(html).not.toContain("alert(1)");
    expect(html).toContain("Before");
    expect(html).toMatch(/After alert\(2\)<\/p>/);
  });

  it("drops raw HTML and its attributes, keeping the text around it", () => {
    const html = render('Hello <b onclick="steal()">bold</b> <iframe src="https://evil.example"></iframe>\n\n<img src=x onerror=alert(1)>');

    expect(html).not.toMatch(/<b[ >]|<iframe|<img|onclick|onerror/);
    expect(html).toContain("Hello bold");
  });

  it("turns a javascript:, data: or relative link into plain text", () => {
    const html = render(
      "[a](javascript:alert(1)) [b](JaVaScRiPt:alert(1)) [c](&#106;avascript:alert(1)) [d](data:text/html,x) [e](/fr/items/1) [f](//evil.example)",
    );

    expect(html).not.toContain("<a ");
    expect(html).not.toMatch(/javascript|data:/i);
    expect(html).toContain("<span>a</span>");
    expect(html).toContain("<span>e</span>");
  });

  it("leaves images out, so a digest loads nothing from elsewhere", () => {
    expect(render("![tracker](https://evil.example/pixel.png)")).not.toContain("<img");
  });

  it("shows code as text and starts headings one level under the page title", () => {
    const html = render("# Title\n\n```\n<script>x</script>\n```");

    expect(html).toContain(">Title</h2>");
    expect(html).not.toContain("<h1");
    expect(html).toContain("&lt;script&gt;x&lt;/script&gt;");
  });
});

describe("markdownLinkUrl", () => {
  it("keeps absolute http and https addresses only", () => {
    expect(markdownLinkUrl("https://example.org/a")).toBe("https://example.org/a");
    expect(markdownLinkUrl("http://example.org")).toBe("http://example.org/");
    expect(markdownLinkUrl("mailto:a@example.org")).toBe("");
    expect(markdownLinkUrl("javascript:alert(1)")).toBe("");
    expect(markdownLinkUrl("/fr/items/1")).toBe("");
  });
});

describe("digest paths", () => {
  it("name a public digest by its pack, week and language", () => {
    expect(publicDigestPath("fr", "salesforce", "2026-12-07", "en")).toBe("/fr/packs/salesforce/digests/2026-12-07-en");
    expect(publicDigestsPath("en", "salesforce")).toBe("/en/packs/salesforce/digests");
    expect(publicDigestsPath("en", "salesforce", 2)).toBe("/en/packs/salesforce/digests?page=2");
  });

  it("read back a week and a language, and refuse anything else", () => {
    expect(parseDigestSlug("2026-12-07-en")).toEqual({ week: "2026-12-07", lang: "en" });
    expect(parseDigestSlug("2026-12-08-en")).toBeNull();
    expect(parseDigestSlug("2026-12-07-de")).toBeNull();
    expect(parseDigestSlug("2026-12-07")).toBeNull();
    expect(parseDigestSlug("12")).toBeNull();
  });
});
