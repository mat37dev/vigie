import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { type RunColumn, RunStrips } from "@/components/charts/run-strips";

const labels = { failed: "Failed sources", ok: "Sources read", added: "New items" };
const column = (id: number, figures: Partial<RunColumn> = {}): RunColumn => ({
  id,
  date: `Dec ${id}`,
  text: `Run ${id} in full`,
  finished: true,
  ok: 60,
  failed: 0,
  added: 5,
  afterBreak: false,
  ...figures,
});
const render = (runs: RunColumn[]) => renderToStaticMarkup(createElement(RunStrips, { runs, labels, title: "The last runs" }));
const heights = (out: string, strip: string) =>
  [...out.matchAll(new RegExp(`<rect data-strip="${strip}"[^>]* height="([\\d.]+)"`, "g"))].map((match) => Number(match[1]));

describe("RunStrips", () => {
  it("shows one failed source among sixty, with its number, in the colour of errors", () => {
    const out = render([column(1), column(2, { ok: 59, failed: 1 })]);

    const [bar] = heights(out, "failed");
    expect(heights(out, "failed")).toHaveLength(1);
    expect(bar).toBeGreaterThanOrEqual(4);
    expect(out).toMatch(/<rect data-strip="failed" data-value="1"[^>]*fill="var\(--color-error\)"/);
    expect(out).toMatch(/<text data-count="failed"[^>]*>1<\/text>/);
  });

  it("still shows it next to a run where every source failed", () => {
    const [one, all] = heights(render([column(1, { ok: 59, failed: 1 }), column(2, { ok: 0, failed: 60 })]), "failed");

    expect(one).toBeGreaterThanOrEqual(4);
    expect(all).toBeGreaterThan(one * 5);
  });

  it("does not draw one failure as high as a general outage", () => {
    const alone = heights(render([column(1, { failed: 1 })]), "failed")[0];
    const outage = heights(render([column(1, { failed: 60 })]), "failed")[0];

    expect(alone).toBeLessThan(outage / 2);
  });

  it("gives each strip its own scale and its name", () => {
    const out = render([column(1, { ok: 60, added: 400 }), column(2, { ok: 30, added: 200 })]);

    for (const strip of ["ok", "added"]) {
      const [full, half] = heights(out, strip);
      expect(half).toBe(full / 2);
    }
    for (const label of Object.values(labels)) expect(out).toContain(`>${label}</text>`);
  });

  it("writes the zeros of the sources read and of the new items, and leaves out those of the failures", () => {
    const out = render([column(1, { ok: 0, failed: 0, added: 0 })]);

    expect([...out.matchAll(/<text data-count="(\w+)"[^>]*>0</g)].map((match) => match[1])).toEqual(["ok", "added"]);
    expect(out).not.toContain("<rect data-strip");
    expect(out).not.toMatch(/NaN|Infinity/);
  });

  it("draws no figure for a run without an end", () => {
    const out = render([column(1, { finished: false, ok: 0, added: 0 })]);

    expect(out).not.toContain("<rect data-strip");
    expect([...out.matchAll(/<text data-count="\w+"[^>]*>([^<]*)</g)].map((match) => match[1])).toEqual(["–", "–", "–"]);
  });

  it("marks the breaks", () => {
    expect(render([column(1), column(2)])).not.toContain("data-break");
    expect(render([column(1), column(2, { afterBreak: true })]).match(/<g data-break/g)).toHaveLength(1);
  });

  it("dates one run in five, and names the strips again for the second row of a phone", () => {
    const out = render(Array.from({ length: 30 }, (_, index) => column(index + 1)));

    expect([...out.matchAll(/>Dec (\d+)</g)].map((match) => Number(match[1]))).toEqual([1, 6, 11, 16, 21, 26]);
    expect(out.match(/>Failed sources</g)).toHaveLength(2);
    expect(out.match(/<text[^>]*class="md:hidden"[^>]*>Failed sources</g)).toHaveLength(1);
  });

  it("is an image with a title, followed by its values for screen readers", () => {
    const out = render([column(1), column(2)]);

    expect(out).toMatch(/role="img" aria-label="The last runs"><div aria-hidden="true"/);
    const list = out.match(/<ul data-chart-values[^>]*class="sr-only"[^>]*>(.*?)<\/ul>/)?.[1] ?? "";
    expect([...list.matchAll(/<li>([^<]*)<\/li>/g)].map((match) => match[1])).toEqual(["Run 1 in full", "Run 2 in full"]);
  });
});
