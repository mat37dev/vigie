import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BarChart } from "@/components/charts/bar-chart";
import { FunnelChart } from "@/components/charts/funnel-chart";
import { LangSplit } from "@/components/charts/lang-split";
import { NotEnoughData } from "@/components/charts/not-enough-data";
import { RisingList } from "@/components/charts/rising-list";

const html = (element: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(element);

describe("BarChart", () => {
  const bars = [
    { label: "8 Dec", value: 15 },
    { label: "9 Dec", value: 0 },
    { label: "10 Dec", value: 44 },
  ];

  it("is an image with a title saying what it shows, and writes each value", () => {
    const out = html(createElement(BarChart, { bars, orientation: "vertical", title: "Items per day, 8 to 10 December" }));

    expect(out).toContain('role="img"');
    expect(out).toContain("<title>Items per day, 8 to 10 December</title>");
    for (const text of ["15", "44", "8 Dec", "10 Dec"]) expect(out).toContain(`>${text}<`);
  });

  it("draws a zero bar with no height, and survives only zeros", () => {
    const out = html(createElement(BarChart, { bars, orientation: "vertical", title: "t" }));
    expect(out).toMatch(/data-value="0"[^>]*height="0"/);

    const zeros = html(createElement(BarChart, { bars: bars.map((bar) => ({ ...bar, value: 0 })), orientation: "vertical", title: "t" }));
    expect(zeros).not.toContain("NaN");
    expect(zeros).not.toContain("Infinity");
  });

  it("draws horizontal bars with their labels", () => {
    const out = html(createElement(BarChart, { bars, orientation: "horizontal", title: "Per axis" }));

    expect(out).toContain('role="img"');
    expect(out).toContain(">10 Dec<");
    expect(out).not.toContain("NaN");
  });

  it("uses one hue from the site palette", () => {
    const out = html(createElement(BarChart, { bars, orientation: "vertical", title: "t" }));
    const fills = new Set([...out.matchAll(/<rect[^>]*fill="([^"]+)"/g)].map((match) => match[1]));

    expect([...fills]).toEqual(["var(--color-link)"]);
  });
});

describe("FunnelChart", () => {
  const labels = { collected: "Collected", passed: "Past the filter", sorted: "Sorted", kept: "Kept" };

  it("shows the four steps with their values", () => {
    const out = html(
      createElement(FunnelChart, { funnel: { collected: 768, passed: 238, sorted: 134, kept: 8 }, labels, title: "Sorting funnel" }),
    );

    expect(out).toContain("<title>Sorting funnel</title>");
    for (const text of ["768", "238", "134", "8", "Collected", "Kept"]) expect(out).toContain(`>${text}<`);
  });

  it("survives an empty funnel", () => {
    const out = html(createElement(FunnelChart, { funnel: { collected: 0, passed: 0, sorted: 0, kept: 0 }, labels, title: "t" }));

    expect(out).not.toContain("NaN");
  });
});

describe("RisingList", () => {
  it("lists the rising terms with their counts", () => {
    const out = html(
      createElement(RisingList, {
        terms: [{ term: "Agentforce", current: 12, previous: 3 }],
        countLabel: (term: { current: number; previous: number }) => `${term.current} this week, ${term.previous} before`,
        emptyText: "Nothing stands out this week.",
      }),
    );

    expect(out).toContain("Agentforce");
    expect(out).toContain("12 this week, 3 before");
  });

  it("says when nothing rises", () => {
    const out = html(createElement(RisingList, { terms: [], countLabel: () => "", emptyText: "Nothing stands out this week." }));

    expect(out).toContain("Nothing stands out this week.");
    expect(out).not.toContain("<li");
  });
});

describe("LangSplit", () => {
  const labels = { fr: "French", en: "English", collected: "Collected", kept: "Kept" };
  const shareLabel = (lang: string, percent: number) => `${lang} ${percent} %`;

  it("gives each language its share of the collected and kept items", () => {
    const out = html(
      createElement(LangSplit, {
        langs: { collected: { fr: 25, en: 75 }, kept: { fr: 1, en: 1 } },
        labels,
        shareLabel,
        title: "Languages",
      }),
    );

    expect(out).toContain("<title>Languages</title>");
    expect(out).toContain("French 25 %");
    expect(out).toContain("English 75 %");
    expect(out).toContain("French 50 %");
  });

  it("survives no items at all", () => {
    const out = html(createElement(LangSplit, { langs: { collected: { fr: 0, en: 0 }, kept: { fr: 0, en: 0 } }, labels, shareLabel, title: "t" }));

    expect(out).not.toContain("NaN");
  });
});

describe("NotEnoughData", () => {
  it("says the chart needs more days", () => {
    expect(html(createElement(NotEnoughData, { text: "Not enough data yet." }))).toContain("Not enough data yet.");
  });
});
