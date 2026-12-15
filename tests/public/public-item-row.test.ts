import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PublicItemRow, type PublicItemRowProps } from "@/components/public-item-row";

function render(overrides: Partial<PublicItemRowProps> = {}): string {
  const props: PublicItemRowProps = {
    title: "A post",
    link: { href: "https://example.com/post", newTabLabel: "(opens in a new tab)" },
    sourceName: "Example feed",
    dateLabel: "8 Dec 2026",
    summary: "What changed.\nWhy it matters.",
    summaryLang: "en",
    scoreLabel: "Score 4 / 6",
    impact: "high",
    impactLabel: "Impact: High",
    axis: { name: "Components", href: "/en/packs/salesforce?axis=components" },
    tags: [
      { name: "lwc", href: "/en/packs/salesforce?tag=lwc" },
      { name: "release", href: "/en/packs/salesforce?tag=release" },
    ],
    tagsLabel: "Tags",
    ...overrides,
  };
  return renderToStaticMarkup(createElement(PublicItemRow, props));
}

describe("PublicItemRow", () => {
  it("shows the source, the date, the score, the impact, the axis, the summary and the tags", () => {
    const markup = render();

    expect(markup).toContain("Example feed");
    expect(markup).toContain("8 Dec 2026");
    expect(markup).toContain("Score 4 / 6");
    expect(markup).toMatch(/data-impact="high"[^>]*>Impact: High</);
    expect(markup).toMatch(/data-summary[^>]*lang="en"[^>]*>What changed.\nWhy it matters.</);
    expect(markup).toContain('aria-label="Tags"');
  });

  it("links the axis and each tag to the pack page filtered by it", () => {
    const markup = render();

    expect(markup).toMatch(/href="\/en\/packs\/salesforce\?axis=components"[^>]*>Components</);
    expect(markup).toContain('href="/en/packs/salesforce?tag=lwc"');
    expect(markup).toContain(">#release<");
  });

  it("links the original in a new tab without an opener, and says so to screen readers", () => {
    const markup = render();

    expect(markup).toContain('href="https://example.com/post"');
    expect(markup).toContain('target="_blank"');
    expect(markup).toContain('rel="noopener noreferrer"');
    expect(markup).toContain('<span class="sr-only"> (opens in a new tab)</span>');
  });

  it("links the item page in the same tab", () => {
    const markup = render({ link: { href: "/en/items/42" } });

    expect(markup).toMatch(/<a[^>]*href="\/en\/items\/42"[^>]*>A post<\/a>/);
    expect(markup).not.toContain('target="_blank"');
  });

  it("leaves the title as text without a link", () => {
    const markup = render({ link: null });

    expect(markup).not.toContain("example.com/post");
    expect(markup).toMatch(/<h2[^>]*>A post<\/h2>/);
  });

  it("shows the language badge only when given, with its label for screen readers", () => {
    expect(render()).not.toContain("data-lang-badge");

    const markup = render({ langBadge: { code: "EN", label: "Summary in English" } });

    expect(markup).toMatch(/data-lang-badge[^>]*title="Summary in English"/);
    expect(markup).toContain('<span aria-hidden="true">EN</span><span class="sr-only">Summary in English</span>');
  });

  it("renders every value as text", () => {
    const markup = render({ title: "<script>alert(1)</script>", summary: "<img src=x onerror=alert(1)>" });

    expect(markup).not.toContain("<script>");
    expect(markup).not.toContain("<img");
  });
});

describe("PublicItemRow kept label", () => {
  it("says who kept the item and when, next to the date", () => {
    const html = render({ keptLabel: "Kept on 11 Dec 2026 by Mathieu" });

    expect(html).toContain("Kept on 11 Dec 2026 by Mathieu");
  });

  it("shows no kept label when none is given", () => {
    expect(render()).not.toContain("Kept on");
  });
});
