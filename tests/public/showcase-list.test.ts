import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ShowcaseList, type ShowcaseListProps, type ShowcaseRow } from "@/components/showcase-list";

const ROW: ShowcaseRow = {
  id: 7,
  title: "What is new in Agentforce",
  href: "https://www.youtube.com/watch?v=Xva4ZI38yzI",
  sourceName: "Salesforce (YouTube)",
  dateLabel: "14 Dec 2026",
  format: { kind: "video", label: "Video" },
  axes: ["AI and agents"],
  thumbnail: "https://i.ytimg.com/vi/Xva4ZI38yzI/mqdefault.jpg",
};

function render(overrides: Partial<ShowcaseListProps> = {}): string {
  const props: ShowcaseListProps = {
    rows: [ROW],
    title: "Official feed",
    unsortedLabel: "Unsorted",
    intro: "What the official sources publish, as it arrives, before the team reads it.",
    newTabLabel: "(opens in a new tab)",
    emptyText: "Nothing yet.",
    ...overrides,
  };
  return renderToStaticMarkup(createElement(ShowcaseList, props));
}

describe("ShowcaseList", () => {
  it("says the feed is unsorted and what it is", () => {
    const html = render();

    expect(html).toContain("Official feed");
    expect(html).toContain("Unsorted");
    expect(html).toContain("before the team reads it");
  });

  it("links each title to the original in a new tab, without an opener", () => {
    const html = render();

    expect(html).toContain('href="https://www.youtube.com/watch?v=Xva4ZI38yzI"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain("(opens in a new tab)");
  });

  it("shows the source, the date, the format and the axes", () => {
    const html = render();

    for (const text of ["Salesforce (YouTube)", "14 Dec 2026", "Video", "AI and agents"]) {
      expect(html).toContain(text);
    }
  });

  it("shows a decorative, lazy thumbnail only when there is one", () => {
    const html = render();
    expect(html).toContain('src="https://i.ytimg.com/vi/Xva4ZI38yzI/mqdefault.jpg"');
    expect(html).toContain('alt=""');
    expect(html).toContain('loading="lazy"');

    expect(render({ rows: [{ ...ROW, thumbnail: null }] })).not.toContain("<img");
  });

  it("marks an item the team kept and links its public page", () => {
    const html = render({ rows: [{ ...ROW, kept: { label: "Selection", href: "/en/items/7" } }] });

    expect(html).toContain("Selection");
    expect(html).toContain('href="/en/items/7"');
    expect(render()).not.toContain("/en/items/7");
  });

  it("says when the feed is empty", () => {
    const html = render({ rows: [] });

    expect(html).toContain("Nothing yet.");
    expect(html).not.toContain("<li");
  });
});
