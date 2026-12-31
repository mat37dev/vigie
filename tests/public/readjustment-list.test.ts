import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import { ReadjustmentList } from "@/components/readjustment-list";
import { pullRequestUrl } from "@/public/params";
import { readjustmentEntries } from "@/public/method";
import type { ReadjustmentLogEntry } from "@/sources/readjustment-log";
import en from "../../messages/en.json";
import fr from "../../messages/fr.json";

const translators = {
  en: createTranslator({ locale: "en", messages: en, namespace: "PublicMethod" }),
  fr: createTranslator({ locale: "fr", messages: fr, namespace: "PublicMethod" }),
};

const LOG: ReadjustmentLogEntry[] = [
  {
    day: "2026-12-15",
    notes: [{ pr: 113, summary: { fr: "Deux flux en moins", en: "Two feeds less" } }],
    added: [{ id: "sf/new", name: "New <channel>" }],
    removed: [
      { id: "sf/rated", name: "Rated", collected: true, retained: 1, sorted: 4 },
      { id: "sf/unsorted", name: "Unsorted", collected: true, retained: 0, sorted: 0 },
      { id: "sf/silent", name: "Silent", collected: false, retained: 0, sorted: 0 },
    ],
  },
];

function render(locale: "en" | "fr", log = LOG): string {
  return renderToStaticMarkup(
    createElement(ReadjustmentList, { entries: readjustmentEntries(log, locale, translators[locale]) }),
  ).replace(/[\u00a0\u202f]/g, " ");
}

describe("ReadjustmentList", () => {
  it("shows the day, the summary, the link to the pull request and the sources", () => {
    const html = render("en");

    expect(html).toContain('<time dateTime="2026-12-15">Dec 15, 2026</time>');
    expect(html).toContain("Two feeds less");
    expect(html).toContain('href="https://github.com/mat37dev/vigie/pull/113"');
    expect(html).toContain("Pull request #113");
    expect(html).toContain("1 source added");
    expect(html).toContain("3 sources removed");
    // Text, never markup.
    expect(html).toContain("New &lt;channel&gt;");
  });

  it("gives a rate only when something was sorted, and says why otherwise", () => {
    const html = render("en");

    expect(html).toContain("Keep rate over its last 30 days: 25% (1 kept out of 4 sorted)");
    expect(html).toContain("Nothing sorted over its last 30 days: no keep rate");
    expect(html).toContain("Nothing received over its last 30 days: no keep rate");
    expect(html).not.toContain("0%");
  });

  it("is written in French on the French page", () => {
    const html = render("fr");

    expect(html).toContain("15 déc. 2026");
    expect(html).toContain("Deux flux en moins");
    expect(html).toContain("Taux de garde sur ses 30 derniers jours : 25 % (1 gardé sur 4 triés)");
    expect(html).toContain("3 sources retirées");
    expect(html).not.toContain("Two feeds less");
  });

  it("shows a change without a pull request, and a pull request without a change", () => {
    const html = render("en", [
      { day: "2026-12-20", notes: [], added: [{ id: "sf/a", name: "Alone" }], removed: [] },
      { day: "2026-12-11", notes: [{ pr: 108, summary: { fr: "Mots-clés", en: "Keywords" } }], added: [], removed: [] },
    ]);

    expect(html).toContain("Alone");
    expect(html).toContain("Keywords");
    expect(html).not.toContain("removed");
    expect(html.match(/github\.com/g)).toHaveLength(1);
  });
});

describe("pullRequestUrl", () => {
  it("is the address of the pull request on the project's repository", () => {
    expect(pullRequestUrl(113)).toBe("https://github.com/mat37dev/vigie/pull/113");
  });
});
