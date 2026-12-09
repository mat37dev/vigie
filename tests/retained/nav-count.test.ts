import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NavCount } from "@/components/nav-count";

const render = (count: number) => renderToStaticMarkup(createElement(NavCount, { count, label: `${count} sheets to review` }));

describe("NavCount", () => {
  it("shows the number, hidden from screen readers, which read the label", () => {
    const markup = render(2);
    expect(markup).toMatch(/data-nav-count[^>]*aria-hidden="true"[^>]*>2</);
    expect(markup).toContain('<span class="sr-only">, 2 sheets to review</span>');
  });

  it("shows nothing for zero", () => {
    expect(render(0)).toBe("");
  });
});
