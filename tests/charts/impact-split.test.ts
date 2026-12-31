import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ImpactSplit, type ImpactSplitProps } from "@/components/charts/impact-split";

const props: Omit<ImpactSplitProps, "rows"> = {
  title: "Impact per axis",
  labels: { high: "High", medium: "Medium", low: "Low" },
  countLabel: (count) => (count === 0 ? "no item" : `${count} items`),
};
const row = (label: string, high: number, medium: number, low: number, link = true): ImpactSplitProps["rows"][number] => ({
  label,
  high,
  medium,
  low,
  link: link ? { href: `/selection?axis=${label}`, label: `${label}: high ${high}, medium ${medium}, low ${low}` } : undefined,
});
const html = (rows: ImpactSplitProps["rows"]) => renderToStaticMarkup(createElement(ImpactSplit, { ...props, rows }));
const parts = (out: string) =>
  [...out.matchAll(/<span data-part="(\w+)" data-value="(\d+)"/g)].map((match) => [match[1], Number(match[2])]);
const widths = (out: string) => [...out.matchAll(/data-bar[^>]*style="width:([\d.]+)%"/g)].map((match) => Number(match[1]));

describe("ImpactSplit", () => {
  it("draws the parts of each axis from high to low, without the empty ones, all bars on one scale", () => {
    const out = html([row("Security", 2, 1, 1), row("AI", 0, 0, 2)]);

    expect(parts(out)).toEqual([["high", 2], ["medium", 1], ["low", 1], ["low", 2]]);
    expect(widths(out)).toEqual([100, 50]);
  });

  it("writes the total and each level in words and numbers, so nothing depends on a colour or a pointer", () => {
    const text = html([row("Security", 2, 0, 1)]).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

    expect(text).toContain("Security");
    expect(text).toContain("3 items");
    expect(text).toContain("High 2");
    expect(text).toContain("Medium 0");
    expect(text).toContain("Low 1");
  });

  it("gives each part its level and value as a tooltip", () => {
    const out = html([row("Security", 2, 0, 1)]);

    expect([...out.matchAll(/data-part[^>]*title="([^"]*)"/g)].map((match) => match[1])).toEqual(["High: 2 items", "Low: 1 items"]);
  });

  it("is a list with a name, whose links say their values to screen readers", () => {
    const out = html([row("Security", 2, 0, 1)]);

    expect(out).toMatch(/<ul[^>]*aria-label="Impact per axis"/);
    expect(out).toMatch(/<a[^>]*aria-label="Security: high 2, medium 0, low 1"/);
  });

  it("says that an axis has no item, without a bar nor a link to an empty page", () => {
    const out = html([row("Security", 1, 0, 0), row("AI", 0, 0, 0)]);

    expect(out.match(/data-bar/g)).toHaveLength(1);
    expect(out.match(/<a /g)).toHaveLength(1);
    expect(out).toContain("no item");
    expect(html([row("AI", 0, 0, 0)])).not.toContain("NaN");
  });

  it("does not link an axis that has no address", () => {
    expect(html([row("retired", 1, 0, 0, false)])).not.toContain("<a ");
  });
});

/*
 * WCAG 1.4.11 asks 3:1 between the parts of a drawing. The levels go from the ink to a hollow part, through a colour
 * halfway: each part stands out from the page and from the part beside it.
 */
describe("the colours of the impact levels", () => {
  const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");
  const [light, dark] = css.split("@media (prefers-color-scheme: dark)");
  const colour = (theme: string, name: string) => theme.match(new RegExp(`--${name}: (#[0-9a-f]{6})`))?.[1] ?? "";
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((start) => {
      const value = parseInt(hex.slice(start, start + 2), 16) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: string, b: string) => {
    const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (high + 0.05) / (low + 0.05);
  };

  it.each([["light", light], ["dark", dark]])("are 3:1 apart from the page and from each other, %s theme", (_name, theme) => {
    const [paper, ink, medium] = ["paper", "ink", "impact-medium"].map((name) => colour(theme, name));

    expect(contrast(medium, paper)).toBeGreaterThanOrEqual(3);
    expect(contrast(ink, medium)).toBeGreaterThanOrEqual(3);
    expect(contrast(ink, paper)).toBeGreaterThanOrEqual(3);
  });
});
