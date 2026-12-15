import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HomeFeedList, type HomeFeedRow } from "@/components/home-feed-list";

const ROW: HomeFeedRow = {
  id: 7,
  title: "Spring '27 release notes",
  href: "https://example.com/spring-27",
  sourceName: "Admins Blog",
  dateLabel: "14 Dec 2026",
  format: { kind: "article", label: "Article" },
};

const render = (rows: HomeFeedRow[]) =>
  renderToStaticMarkup(createElement(HomeFeedList, { rows, newTabLabel: "(opens in a new tab)" }));

describe("HomeFeedList", () => {
  it("links each item to the original in a new tab, with its source and date", () => {
    const html = render([ROW]);

    expect(html).toContain('href="https://example.com/spring-27"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain("Admins Blog");
    expect(html).toContain("14 Dec 2026");
    expect(html).toContain("Spring &#x27;27 release notes");
  });

  it("marks an item the team kept, linking to its public page, so it never passes for unsorted", () => {
    const html = render([ROW, { ...ROW, id: 8, kept: { label: "Selected", href: "/en/items/8" } }]);

    expect(html.match(/data-kept/g)).toHaveLength(1);
    expect(html).toContain('href="/en/items/8"');
    expect(html).toContain("Selected");
  });
});
