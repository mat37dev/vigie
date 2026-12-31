import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DecisionChain, type DecisionChainProps } from "@/components/decision-chain";
import type { Evidence } from "@/decision/queries";
import { evidenceEntries } from "@/public/decision";

const DATE = new Date("2027-03-01T10:00:00Z");

const EVIDENCE: Evidence[] = [
  {
    kind: "item",
    id: 12,
    title: "Beds <warm> up",
    sourceName: "Green Thumb",
    date: DATE,
    summary: "Warmer by three degrees.",
    summaryLang: "en",
    impact: "high",
    impactNote: "Sowing starts earlier.",
  },
  { kind: "article", slug: "clay", title: "Sol argileux", lang: "fr", body: "## Constat\n\nLe **sol** colle.", date: DATE, impact: "medium", citedCount: 2 },
  { kind: "article", slug: "bare", title: "Sans info", lang: "fr", body: "", date: DATE, impact: null, citedCount: 0 },
];

const WORDS = {
  item: "Item kept",
  article: "Article",
  impact: (level: string) => `Impact: ${level}`,
  articleImpact: (count: number) => `The highest of ${count}`,
  summaryLang: (lang: string) => `Summary in ${lang}`,
  articleLang: (lang: string) => `Article in ${lang}`,
};

const LABELS = {
  question: "The question",
  evidence: "What was found",
  evidenceIntro: "Read and kept.",
  noEvidence: "Nothing yet.",
  decision: "The decision",
  status: "Final",
  date: "Decided on Mar 30, 2027",
};

function render(props: Partial<DecisionChainProps> = {}): string {
  return renderToStaticMarkup(
    createElement(DecisionChain, {
      question: "Raised beds?",
      evidence: evidenceEntries(EVIDENCE, "en", "garden", WORDS),
      decision: { status: "final", text: "Yes, for **half**.\n\n<script>alert(1)</script>" },
      labels: LABELS,
      ...props,
    }),
  );
}

describe("evidenceEntries", () => {
  it("links each element to its public page in the locale of the page", () => {
    const [item, article] = evidenceEntries(EVIDENCE, "en", "garden", WORDS);
    expect(item.href).toBe("/en/items/12");
    expect(item.details).toEqual(["Item kept", "Green Thumb", "Mar 1, 2027"]);
    expect(item.langBadge).toBeUndefined();
    expect(article.href).toBe("/en/packs/garden/articles/clay");
    expect(article.text).toBe("Le sol colle.");
    expect(article.langBadge).toEqual({ code: "FR", label: "Article in fr" });
  });

  it("gives an article the impact of what it cites, in the language of the page, or none", () => {
    const [, cited, bare] = evidenceEntries(EVIDENCE, "en", "garden", WORDS);
    expect(cited.impact).toEqual({ level: "medium", label: "Impact: medium", note: "The highest of 2", noteLang: "en" });
    expect(bare.impact).toBeUndefined();
  });
});

describe("DecisionChain", () => {
  it("reads question, evidence with its impact, then decision", () => {
    const html = render();
    const order = ["Raised beds?", "Beds &lt;warm&gt; up", "Impact: high", "Sowing starts earlier.", "Sol argileux", "<strong>half</strong>"];
    const places = order.map((text) => html.indexOf(text));
    expect(places).not.toContain(-1);
    expect(places).toEqual([...places].sort((a, b) => a - b));
    expect(html).not.toContain("<script");
  });

  it("tells a draft from a final decision", () => {
    const final = render();
    expect(final).toContain('data-decision="final"');
    expect(final).not.toContain("may change");

    const draft = render({
      decision: { status: "draft", text: "Maybe." },
      labels: { ...LABELS, status: "Provisional", draftNote: "It may change." },
    });
    expect(draft).toContain('data-decision="draft"');
    expect(draft).toContain("Provisional");
    expect(draft).toContain("It may change.");
  });

  it("stands without any evidence to show", () => {
    const html = render({ evidence: [] });
    expect(html).toContain("Nothing yet.");
    expect(html).toContain("Raised beds?");
  });
});
