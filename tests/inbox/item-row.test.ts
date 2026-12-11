import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ItemRow, type ItemRowProps } from "@/components/item-row";

function render(overrides: Partial<ItemRowProps> = {}, children?: string): string {
  const props: ItemRowProps = {
    title: "A post",
    url: "https://example.com/post",
    sourceName: "Example feed",
    dateLabel: "8 Dec 2026",
    excerpt: "A short excerpt",
    axes: ["Components"],
    read: false,
    unreadLabel: "Unread:",
    ...overrides,
  };
  return renderToStaticMarkup(createElement(ItemRow, props, children));
}

describe("ItemRow", () => {
  it("a title containing <script> is rendered as text", () => {
    const markup = render({
      title: "<script>alert(1)</script>",
      excerpt: "<img src=x onerror=alert(1)>",
      sourceName: "<b>feed</b>",
    });

    expect(markup).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(markup).not.toContain("<script");
    expect(markup).not.toContain("<img");
    expect(markup).not.toContain("<b>");
  });

  it("shows the format as a word, with a decorative icon, before the source", () => {
    const markup = render({ format: { kind: "video", label: "Vidéo" } });

    expect(markup).toMatch(/<span data-format="video"[^>]*><svg aria-hidden="true"[^>]*>.*<\/svg>Vidéo<\/span>/);
    expect(markup.indexOf('data-format="video"')).toBeLessThan(markup.indexOf("Example feed"));
  });

  it("shows no format badge when none is given", () => {
    expect(render()).not.toContain("data-format");
  });

  it("links an http or https URL in a new tab without an opener", () => {
    const markup = render();

    expect(markup).toContain('href="https://example.com/post"');
    expect(markup).toContain('target="_blank"');
    expect(markup).toContain('rel="noopener noreferrer"');
  });

  it("a javascript: URL is not rendered as an href", () => {
    for (const url of ["javascript:alert(1)", "JavaScript:alert(1)", "data:text/html,<p>x</p>", "not a url", ""]) {
      const markup = render({ url, title: "Plain title" });

      expect(markup, url).not.toContain("href=");
      expect(markup, url).not.toContain("<a ");
      expect(markup, url).toContain("Plain title");
    }
  });

  it("an unlinked title is escaped too", () => {
    const markup = render({ url: "javascript:alert(1)", title: "<script>alert(1)</script><b onmouseover=x>" });

    expect(markup).toContain("&lt;script&gt;alert(1)&lt;/script&gt;&lt;b onmouseover=x&gt;");
    expect(markup).not.toContain("<script");
    expect(markup).not.toContain("<b ");
    expect(markup).not.toContain("<a ");
  });

  it("shows the source, the date, the excerpt and the axes", () => {
    const markup = render({ axes: ["Components", "Flows"] });

    for (const text of ["Example feed", "8 Dec 2026", "A short excerpt", "Components", "Flows"]) {
      expect(markup).toContain(text);
    }
  });

  it("omits the axes list and the excerpt when there are none", () => {
    const markup = render({ axes: [], excerpt: "" });

    expect(markup).not.toContain("data-axes");
    expect(markup).not.toContain("data-excerpt");
  });

  it("renders its children after the content", () => {
    expect(render({}, "ACTIONS")).toContain("ACTIONS");
  });

  it("an unread item is announced as unread and marked with a dot", () => {
    const markup = render({ read: false });

    expect(markup).toContain('data-read="false"');
    expect(markup).toContain('<span class="sr-only">Unread: </span>');
    expect(markup).toContain('aria-hidden="true"');
  });

  it("a read item carries neither the label nor the dot", () => {
    const markup = render({ read: true });

    expect(markup).toContain('data-read="true"');
    expect(markup).not.toContain("Unread:");
    expect(markup).not.toContain('aria-hidden="true"');
  });
});

describe("ItemRow, also seen in", () => {
  it("shows the other sources when there are some, as text", () => {
    const markup = render({ alsoSeenIn: "Also seen in: <b>Alpha</b> and Beta" });

    expect(markup).toContain("data-also-seen-in");
    expect(markup).toContain("Also seen in: &lt;b&gt;Alpha&lt;/b&gt; and Beta");
  });

  it("shows nothing when no other source brought the link", () => {
    expect(render()).not.toContain("data-also-seen-in");
    expect(render({ alsoSeenIn: "" })).not.toContain("data-also-seen-in");
  });
});
