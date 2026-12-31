import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SampleRow, type SampleRowProps } from "@/components/sample-row";
import { filterSamplePath } from "@/filter-sample/paths";

function render(overrides: Partial<SampleRowProps> = {}, children?: string): string {
  const props: SampleRowProps = {
    title: "A post",
    url: "https://example.com/post",
    sourceName: "Example feed",
    dateLabel: "8 Dec 2026",
    format: { kind: "article", label: "Article" },
    excerpt: "What it says.",
    axes: ["Components"],
    newTabLabel: "(opens in a new tab)",
    ...overrides,
  };
  return renderToStaticMarkup(createElement(SampleRow, props, children));
}

describe("SampleRow", () => {
  it("shows what the member needs to judge the item, and the action", () => {
    const markup = render({}, "Rescue");
    for (const text of ["A post", "Example feed", "8 Dec 2026", "Article", "What it says.", "Components", "Rescue"]) {
      expect(markup).toContain(text);
    }
    expect(markup).toMatch(/href="https:\/\/example.com\/post" target="_blank" rel="noopener noreferrer"/);
    expect(markup).not.toContain("data-sample-status");
  });

  it("says what became of the item", () => {
    expect(render({ statusLabel: "Rescued by Alice" })).toMatch(/data-sample-status[^>]*>Rescued by Alice</);
  });

  it("renders text only, links http(s) addresses only and leaves out what is empty", () => {
    const markup = render({ title: "<b>x</b>", url: "javascript:alert(1)", excerpt: "", axes: [] });
    expect(markup).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(markup).not.toContain("<a ");
    expect(markup).not.toMatch(/data-excerpt|data-axes/);
  });
});

describe("filterSamplePath", () => {
  it("carries the pack when there is one", () => {
    expect(filterSamplePath("fr")).toBe("/fr/app/sources/filtered");
    expect(filterSamplePath("en", "salesforce")).toBe("/en/app/sources/filtered?pack=salesforce");
  });
});
