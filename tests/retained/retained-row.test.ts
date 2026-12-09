import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RetainedRow, type RetainedRowProps } from "@/components/retained-row";

function render(overrides: Partial<RetainedRowProps> = {}, children?: string): string {
  const props: RetainedRowProps = {
    title: "A post",
    url: "https://example.com/post",
    sourceName: "Example feed",
    dateLabel: "8 Dec 2026",
    summary: "What changed.\nWhy it matters.",
    scoreLabel: "Score 4 / 6",
    impact: "high",
    impactLabel: "Impact: High",
    axisLabel: "Components",
    tags: ["lwc", "release"],
    tagsLabel: "Tags",
    keptLabel: "Kept by Alice on 9 Dec 2026",
    newTabLabel: "(opens in a new tab)",
    ...overrides,
  };
  return renderToStaticMarkup(createElement(RetainedRow, props, children));
}

describe("RetainedRow", () => {
  it("shows the score, the impact in words, the axis, the tags, the summary and who kept it", () => {
    const markup = render();

    expect(markup).toContain("Score 4 / 6");
    expect(markup).toMatch(/data-impact="high"[^>]*>Impact: High</);
    expect(markup).toContain(">Components<");
    expect(markup).toContain('aria-label="Tags"');
    expect(markup).toContain("#lwc");
    expect(markup).toContain("#release");
    expect(markup).toMatch(/data-summary[^>]*line-clamp-3[^>]*>What changed.\nWhy it matters.</);
    expect(markup).toContain("Kept by Alice on 9 Dec 2026");
    expect(markup).toContain("Example feed");
    expect(markup).toContain("8 Dec 2026");
  });

  it("links the original in a new tab without an opener, and says so to screen readers", () => {
    const markup = render();

    expect(markup).toContain('href="https://example.com/post"');
    expect(markup).toContain('target="_blank"');
    expect(markup).toContain('rel="noopener noreferrer"');
    expect(markup).toContain('<span class="sr-only"> (opens in a new tab)</span>');
  });

  it("does not link an address that is not http or https", () => {
    for (const url of ["javascript:alert(1)", "data:text/html,x", ""]) {
      const markup = render({ url, title: "Plain title" });

      expect(markup, url).not.toContain("<a ");
      expect(markup, url).toContain("Plain title");
    }
  });

  it("renders every value as text", () => {
    const markup = render({
      title: "<script>alert(1)</script>",
      summary: "<img src=x onerror=alert(1)>",
      tags: ["<b>"],
      keptLabel: "Kept by <i>x</i>",
    });

    expect(markup).not.toContain("<script");
    expect(markup).not.toContain("<img");
    expect(markup).not.toContain("<b>");
    expect(markup).not.toContain("<i>");
  });

  it("leaves out an empty tag list and a missing kept line", () => {
    const markup = render({ tags: [], keptLabel: undefined });

    expect(markup).not.toContain("data-tags");
    expect(markup).not.toContain("data-kept");
  });

  it("shows the actions given as children", () => {
    expect(render({}, "Edit the sheet")).toContain("Edit the sheet");
  });
});

describe("RetainedRow review badge", () => {
  it("shows who asked for a review while the request is open", () => {
    const markup = render({ reviewLabel: "Review requested by Bruno" });
    expect(markup).toMatch(/data-review[^>]*>Review requested by Bruno</);
  });

  it("shows no badge without an open request", () => {
    expect(render()).not.toContain("data-review");
  });
});
