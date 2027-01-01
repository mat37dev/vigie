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
    const barX = Number(out.match(/<rect data-value[^>]*? x="(\d+)"/)?.[1]);

    // About 7 units per character at the 12-unit font size.
    expect(barX).toBeGreaterThanOrEqual("Outils et design systems".length * 7);
  });

  it("uses one hue from the site palette", () => {
    const out = html(createElement(BarChart, { bars, orientation: "vertical", title: "t" }));
    const fills = new Set([...out.matchAll(/<rect data-value[^>]*fill="([^"]+)"/g)].map((match) => match[1]));

    expect([...fills]).toEqual(["var(--color-link)"]);
  });
});

describe("BarChart over more than ten bars", () => {
  const drawingOf = (count: number) => {
    const bars = Array.from({ length: count }, (_, index) => ({
      label: index % 5 === 0 || index === count - 1 ? `Day ${index + 1}` : "",
      srLabel: `Day ${index + 1}`,
      value: index % 7 === 0 ? 0 : index * 12,
    }));
    return { bars, out: html(createElement(BarChart, { bars, orientation: "vertical", title: "Items per day" })) };
  };

  it.each([30, 90])("has one drawing of %i bars, whose text is not scaled down and is at least 11 px high", (count) => {
    const { out } = drawingOf(count);

    expect(out.match(/<svg/g)).toHaveLength(1);
    expect(out).toContain("<title>Items per day</title>");
    expect(out).not.toContain("viewBox");
    expect(out).not.toContain("hidden");
    const sizes = [...out.matchAll(/font-size="(\d+)"/g)].map((match) => Number(match[1]));
    expect(sizes.length).toBeGreaterThan(0);
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(11);
  });

  it.each([30, 90])("breaks %i bars into rows of ten, all on the same scale", (count) => {
    const { out } = drawingOf(count);
    const rects = [...out.matchAll(/<rect data-value="(\d+)" x="([\d.]+)%" y="(\d+)" width="[\d.]+%" height="(\d+)"/g)];

    expect(rects).toHaveLength(count);
    expect(new Set(rects.map((rect) => rect[2])).size).toBe(10);
    expect(new Set(rects.map((rect) => Number(rect[3]) + Number(rect[4]))).size).toBe(count / 10);
    const heights = new Map(rects.map((rect) => [Number(rect[1]), Number(rect[4])]));
    const [most, half] = [count - 1, Math.round(count / 2)].map((index) => (index % 7 === 0 ? index - 1 : index));
    expect(heights.get(most * 12)! / heights.get(half * 12)!).toBeCloseTo(most / half, 1);
  });

  it("gives screen readers the values once, one per day", () => {
    const { bars, out } = drawingOf(90);

    expect(out.match(/data-chart-values/g)).toHaveLength(1);
    const read = [...out.matchAll(/<li>([^<]*)<\/li>/g)].map((match) => match[1]);
    expect(read).toEqual(bars.map((bar) => `${bar.srLabel}: ${bar.value}`));
  });

  it("keeps a scaled drawing for a chart that fits in one row", () => {
    const { out } = drawingOf(7);
    expect(out.match(/<svg/g)).toHaveLength(1);
    expect(out).toContain("viewBox");
  });
});

describe("the tooltip of a bar", () => {
  const bars = [
    { label: "8 Dec", value: 15 },
    { label: "", srLabel: "9 Dec", value: 0 },
  ];
  const valueText = (label: string, value: number) => `${label} = ${value} items`;
  const tooltips = (out: string) => [...out.matchAll(/<g[^>]*><title>([^<]*)<\/title>/g)].map((match) => match[1]);

  it.each(["vertical", "horizontal"] as const)("gives the full label and the value of each %s bar, as screen readers hear them", (orientation) => {
    const out = html(createElement(BarChart, { bars, orientation, title: "t", valueText }));

    expect(tooltips(out)).toEqual(["8 Dec = 15 items", "9 Dec = 0 items"]);
    expect(out).toContain("<li>9 Dec = 0 items</li>");
  });

  it("is there for each bar of a chart in rows, zeros included: the whole column answers the pointer", () => {
    const many = Array.from({ length: 30 }, (_, index) => ({ label: `D${index}`, value: 0 }));
    const out = html(createElement(BarChart, { bars: many, orientation: "vertical", title: "t" }));

    expect(tooltips(out)).toEqual(many.map((bar) => `${bar.label}: 0`));
    expect(out.match(/<rect data-hit/g)).toHaveLength(30);
    expect(out).not.toMatch(/<rect data-hit[^>]*height="0"/);
  });

  it("is on the steps of the funnel and on each part of the language split", () => {
    const funnel = html(
      createElement(FunnelChart, {
        funnel: { collected: 768, passed: 238, sorted: 134, kept: 8 },
        labels: { collected: "Collected", passed: "Past the filter", sorted: "Sorted", kept: "Kept" },
        title: "t",
        valueText,
      }),
    );
    expect(tooltips(funnel)).toEqual(["Collected = 768 items", "Past the filter = 238 items", "Sorted = 134 items", "Kept = 8 items"]);

    const split = html(
      createElement(LangSplit, {
        langs: { collected: { fr: 25, en: 75 }, kept: { fr: 0, en: 0 } },
        labels: { fr: "French", en: "English", collected: "Collected", kept: "Kept" },
        shareLabel: (lang: string, percent: number) => `${lang} ${percent} %`,
        title: "t",
      }),
    );
    expect([...split.matchAll(/<rect[^>]*><title>([^<]*)<\/title>/g)].map((match) => match[1])).toEqual([
      "Collected: French 25 %",
      "Collected: English 75 %",
      "Kept: French 0 %",
      "Kept: English 0 %",
    ]);
  });
});

describe("a chart whose bars are links", () => {
  const bars = [
    { label: "Security", value: 12, link: { href: "/en/packs/crm/selection?axis=security", label: "Security: 12 items. See the kept ones" } },
    { label: "AI", value: 0, link: { href: "/en/packs/crm/selection?axis=ai", label: "AI: 0 items. See the kept ones" } },
  ];
  const out = html(createElement(BarChart, { bars, orientation: "horizontal", title: "Per axis" }));

  it("has one link per bar, named with its label and value, even for a bar of zero", () => {
    const links = [...out.matchAll(/<a[^>]*>/g)].map((match) => match[0]);

    expect(links).toHaveLength(2);
    expect(links[0]).toContain('href="/en/packs/crm/selection?axis=security"');
    expect(links[0]).toContain('aria-label="Security: 12 items. See the kept ones"');
    expect(links[1]).toContain('aria-label="AI: 0 items. See the kept ones"');
  });

  it("is a group rather than an image, which would hide its links from screen readers, and does not say the values twice", () => {
    expect(out).not.toContain('role="img"');
    expect(out).toMatch(/<svg role="group" aria-label="Per axis"/);
    expect(out).not.toContain("data-chart-values");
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
  const week = (count: number | null, index: number) => ({ from: `2026-12-0${index + 1}`, to: `2026-12-1${index}`, count });
  const list = (weeks: Array<number | null>) =>
    html(
      createElement(RisingList, {
        terms: [{ term: "Agentforce", current: 12, previous: 3, weeks: weeks.map(week) }],
        countLabel: (term) => `${term.current} this week, ${term.previous} before`,
        weeksLabel: (term) => `${term.term} per week`,
        weekText: ({ from, count }) => `${from}: ${count ?? "no data"}`,
        note: "Each bar is a week.",
        missingNote: "Dashes: no data.",
        emptyText: "Nothing stands out this week.",
      }),
    );

  it("lists the rising terms with their counts", () => {
    const out = list([0, 3, 12]);

    expect(out).toContain("Agentforce");
    expect(out).toContain("12 this week, 3 before");
  });

  it("draws the weeks of a term, each with its value and its tooltip, under a name that says them", () => {
    const out = list([0, 3, 12]);

    expect(out).toMatch(/role="img"[^>]*aria-label="Agentforce per week"/);
    expect([...out.matchAll(/<rect data-value="(\d+)"/g)].map((match) => match[1])).toEqual(["3", "12"]);
    for (const text of ["0", "3", "12"]) expect(out).toContain(`>${text}</text>`);
    expect(out).toContain("<title>2026-12-02: 3</title>");
    expect(out).toContain("Each bar is a week.");
  });

  it("draws a week without data as a dash, not as a zero, and says what the dash means", () => {
    const out = list([null, 0, 12]);

    expect(out.match(/data-missing/g)).toHaveLength(1);
    expect(out).toMatch(/data-missing="true"><title>[^<]*<\/title><rect data-hit[^>]*><\/rect><line x1="6" x2="14"[^>]*><\/line><\/g>/);
    expect(out.match(/>0<\/text>/g)).toHaveLength(1);
    expect(out).toContain("<title>2026-12-01: no data</title>");
    expect(out).toContain("Dashes: no data.");
    expect(list([0, 3, 12])).not.toContain("Dashes: no data.");
  });

  it("keeps a small count visible beside a large one", () => {
    expect(list([1, 3, 400])).toMatch(/<rect data-value="1"[^>]*height="2"/);
  });

  it("says when nothing rises", () => {
    const out = html(
      createElement(RisingList, {
        terms: [],
        countLabel: () => "",
        weeksLabel: () => "",
        weekText: () => "",
        note: "Each bar is a week.",
        missingNote: "",
        emptyText: "Nothing stands out this week.",
      }),
    );

    expect(out).toContain("Nothing stands out this week.");
    expect(out).not.toContain("<li");
    expect(out).not.toContain("Each bar is a week.");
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
