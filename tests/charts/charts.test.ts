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

  it("gives screen readers every value as text, with the full label of a bar whose label is not written", () => {
    const out = html(
      createElement(BarChart, {
        bars: [
          { label: "8 Dec", value: 15 },
          { label: "", srLabel: "9 Dec", value: 0 },
        ],
        orientation: "vertical",
        title: "Items per day",
      }),
    );

    const list = out.match(/<ul data-chart-values[^>]*class="sr-only"[^>]*>(.*?)<\/ul>/)?.[1] ?? "";
    expect(list).toContain("<li>8 Dec: 15</li>");
    expect(list).toContain("<li>9 Dec: 0</li>");
  });

  it("makes room for long horizontal labels, so they never run over the bars", () => {
    const long = [
      { label: "Outils et design systems", value: 12 },
      { label: "IA", value: 3 },
    ];
    const out = html(createElement(BarChart, { bars: long, orientation: "horizontal", title: "Per axis" }));
    const barX = Number(out.match(/<rect[^>]*? x="(\d+)"/)?.[1]);

    // About 7 units per character at the 12-unit font size.
    expect(barX).toBeGreaterThanOrEqual("Outils et design systems".length * 7);
  });

  it("uses one hue from the site palette", () => {
    const out = html(createElement(BarChart, { bars, orientation: "vertical", title: "t" }));
    const fills = new Set([...out.matchAll(/<rect[^>]*fill="([^"]+)"/g)].map((match) => match[1]));

    expect([...fills]).toEqual(["var(--color-link)"]);
  });
});

describe("BarChart over a month", () => {
  const month = Array.from({ length: 30 }, (_, index) => ({
    label: index % 5 === 0 || index === 29 ? `Dec ${index + 1}` : "",
    srLabel: `Dec ${index + 1}`,
    value: index % 7 === 0 ? 0 : index * 12,
  }));
  const out = html(createElement(BarChart, { bars: month, orientation: "vertical", title: "Items per day, December" }));
  const drawings = [...out.matchAll(/<svg[^>]*>.*?<\/svg>/g)].map((match) => match[0]);
  const narrow = drawings.find((svg) => svg.includes('data-drawing="rows"')) ?? "";
  const wide = drawings.find((svg) => !svg.includes('data-drawing="rows"')) ?? "";
  const written = (svg: string) => [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((match) => match[1]).filter(Boolean);

  it("has a drawing for narrow screens whose text is not scaled down and is at least 11 px high", () => {
    expect(drawings).toHaveLength(2);
    expect(narrow).not.toContain("viewBox");
    const sizes = [...narrow.matchAll(/font-size="(\d+)"/g)].map((match) => Number(match[1]));
    expect(sizes.length).toBeGreaterThan(0);
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(11);
  });

  it("breaks the narrow drawing into rows of ten bars, all on the same scale", () => {
    const rects = [...narrow.matchAll(/<rect data-value="(\d+)" x="([\d.]+)%" y="(\d+)" width="[\d.]+%" height="(\d+)"/g)];
    expect(rects).toHaveLength(30);
    expect(new Set(rects.map((rect) => rect[2])).size).toBe(10);
    expect(new Set(rects.map((rect) => Number(rect[3]) + Number(rect[4]))).size).toBe(3);
    const heights = new Map(rects.map((rect) => [Number(rect[1]), Number(rect[4])]));
    expect(heights.get(29 * 12)! / heights.get(15 * 12)!).toBeCloseTo(29 / 15, 1);
  });

  it("writes the same labels and values in both drawings, and shows one at a time", () => {
    expect(written(narrow)).toEqual(written(wide));
    for (const svg of drawings) expect(svg).toContain("<title>Items per day, December</title>");
    expect(narrow).toMatch(/class="[^"]*min-\[60rem\]:hidden/);
    expect(wide).toMatch(/class="[^"]*max-\[60rem\]:hidden/);
  });

  it("gives screen readers the values once, one per day", () => {
    expect(out.match(/data-chart-values/g)).toHaveLength(1);
    const read = [...out.matchAll(/<li>([^<]*)<\/li>/g)].map((match) => match[1]);
    expect(read).toEqual(month.map((bar) => `${bar.srLabel}: ${bar.value}`));
  });

  it("keeps a single drawing for a chart that fits in one row", () => {
    const week = html(createElement(BarChart, { bars: month.slice(0, 7), orientation: "vertical", title: "t" }));
    expect(week.match(/<svg/g)).toHaveLength(1);
    expect(week).not.toContain("hidden");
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
    expect(out).toMatch(/<ul data-chart-values[^>]*class="sr-only"/);
  });

  it("leaves a gap between the two parts, and keeps a part of 1 % visible", () => {
    const out = html(
      createElement(LangSplit, { langs: { collected: { fr: 99, en: 1 }, kept: { fr: 4, en: 0 } }, labels, shareLabel, title: "t" }),
    );
    const rects = [...out.matchAll(/<rect x="(\d+)" y="\d+" width="(\d+)"/g)].map((match) => ({ x: Number(match[1]), width: Number(match[2]) }));
    const [collectedFr, collectedEn, keptFr, keptEn] = rects;

    expect(collectedEn.x).toBeGreaterThan(collectedFr.x + collectedFr.width);
    expect(collectedEn.width).toBeGreaterThan(0);
    expect(collectedEn.x + collectedEn.width).toBe(keptFr.x + keptFr.width);
    expect(keptEn.width).toBe(0);
  });

  it("survives no items at all", () => {
    const out = html(createElement(LangSplit, { langs: { collected: { fr: 0, en: 0 }, kept: { fr: 0, en: 0 } }, labels, shareLabel, title: "t" }));

    expect(out).not.toContain("NaN");
    // An empty track, not a bar that reads as 100 % English.
    expect(out).not.toMatch(/<rect[^>]*fill="var\(--color-muted\)"/);
  });
});

describe("NotEnoughData", () => {
  it("says the chart needs more days", () => {
    expect(html(createElement(NotEnoughData, { text: "Not enough data yet." }))).toContain("Not enough data yet.");
  });
});
