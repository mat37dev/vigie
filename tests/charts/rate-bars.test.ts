import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RateBars } from "@/components/charts/rate-bars";
import { LOW_YIELD_MAX_RATE } from "@/sources/readjustment";

const bars = [
  { id: "a", label: "Salesforce Investor Relations press releases", rate: 0, value: "0%", count: "0 of 12", text: "Investor Relations: 0%, 0 of 12" },
  { id: "b", label: "Blog", rate: 1 / 3, value: "33%", count: "1 of 3", text: "Blog: 33%, 1 of 3", mark: createElement("em", null, "Removed") },
  { id: "c", label: "Forum", rate: 1, value: "100%", count: "50 of 50", text: "Forum: 100%, 50 of 50" },
];
const render = (threshold = LOW_YIELD_MAX_RATE) =>
  renderToStaticMarkup(createElement(RateBars, { bars, threshold, thresholdLabel: "Low-yield threshold: 10%", title: "Retention rate per source" }));

describe("RateBars", () => {
  it("draws every bar on a scale from 0 to 100%, whatever the largest rate", () => {
    const widths = [...render().matchAll(/<rect data-rate="[^"]*"[^>]* width="([\d.]+)%"/g)].map((match) => Number(match[1]));

    expect(widths[0]).toBe(0);
    expect(widths[1]).toBeCloseTo(33.33, 1);
    expect(widths[2]).toBe(100);
  });

  it("draws the threshold it is given across every row, and names it", () => {
    const lines = (out: string) => [...out.matchAll(/<line data-threshold[^>]* x1="([\d.]+)%" x2="([\d.]+)%"/g)].map((match) => [match[1], match[2]]);

    expect(lines(render())).toEqual(bars.map(() => [String(LOW_YIELD_MAX_RATE * 100), String(LOW_YIELD_MAX_RATE * 100)]));
    expect(lines(render(0.25))[0]).toEqual(["25", "25"]);
    expect(render()).toContain("Low-yield threshold: 10%");
  });

  it("writes the whole name, the rate and the number of items of each source, and its mark", () => {
    const out = render();

    for (const { label, value, count } of bars) {
      for (const text of [label, value, count]) expect(out).toContain(`>${text}<`);
    }
    expect(out).toContain("<em>Removed</em>");
  });

  it("is an image with a title, followed by its values for screen readers", () => {
    const out = render();

    expect(out).toMatch(/role="img" aria-label="Retention rate per source"><div aria-hidden="true"/);
    const list = out.match(/<ul data-chart-values[^>]*class="sr-only"[^>]*>(.*?)<\/ul>/)?.[1] ?? "";
    expect([...list.matchAll(/<li>([^<]*)<\/li>/g)].map((match) => match[1])).toEqual(bars.map((bar) => bar.text));
  });

  it("uses the hue of the other charts", () => {
    const fills = new Set([...render().matchAll(/<rect[^>]*fill="([^"]+)"/g)].map((match) => match[1]));

    expect([...fills]).toEqual(["var(--color-link)"]);
  });
});
