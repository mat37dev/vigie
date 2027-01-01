import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PublicItemSheet, type PublicItemSheetProps } from "@/components/public-item-sheet";
import type { Db } from "@/db/client";
import { itemSheets } from "@/db/schema";
import { getPublicItem, type PublicItemDetails } from "@/public/queries";
import { CRITERIA } from "@/sheets/fields";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack, addUser } from "../helpers/inbox";

const LABELS: PublicItemSheetProps["labels"] = {
  back: "Back to Salesforce",
  readOriginal: "Read the original",
  newTab: "(opens in a new tab)",
  pack: "Topic",
  axis: "Axis",
  summary: "Summary",
  reliability: "Reliability",
  met: "Met",
  notMet: "Not met",
  impact: "Impact",
  tags: "Tags",
  links: "Cross-check links",
};

/** The props the page builds from a public item, with English labels. */
function propsOf(item: PublicItemDetails, overrides: Partial<PublicItemSheetProps> = {}): PublicItemSheetProps {
  return {
    title: item.title,
    url: item.url,
    sourceName: item.sourceName,
    publishedLabel: "Published on 8 Dec 2026",
    keptLabel: "Kept on 9 Dec 2026",
    pack: { name: "Salesforce", href: "/en/packs/salesforce" },
    axis: { name: "Components", href: "/en/packs/salesforce?axis=components" },
    summary: item.summary,
    summaryLang: item.summaryLang,
    scoreLabel: `Score ${item.score} / 6`,
    criteria: CRITERIA.map((criterion) => ({ label: `Criterion ${criterion}`, met: item.criteria[criterion] })),
    impact: item.impact,
    impactLabel: "Medium",
    impactNote: item.impactNote,
    tags: item.tags.map((tag) => ({ name: tag, href: `/en/packs/salesforce?tag=${tag}` })),
    links: item.links,
    labels: LABELS,
    ...overrides,
  };
}

const render = (props: PublicItemSheetProps) => renderToStaticMarkup(createElement(PublicItemSheet, props));

let db: Db;
let item: PublicItemDetails;

beforeEach(async () => {
  db = await createTestDb();
  await addPack(db, "salesforce");
  await addUser(db, "alice");
  const id = await addItem(db, "salesforce", {
    title: "A kept post",
    url: "https://example.com/kept",
    excerpt: "PRIVATE-EXCERPT-91c2: the feed's own words",
    state: "retained",
    decidedBy: "alice",
    decidedAt: new Date(),
  });
  await db.insert(itemSheets).values({
    itemId: id,
    summary: "What changed.\nWhy it matters.",
    summaryLang: "en",
    authorIdentity: true,
    intention: false,
    freshness: true,
    evidence: true,
    crossChecked: false,
    relevance: true,
    impact: "medium",
    impactNote: "It changes the build.",
    axis: "components",
    tags: ["lwc", "release"],
    // Stored before the address check, or written by hand: only the http(s) ones may become links.
    links: ["https://example.org/a", "javascript:alert(1)", "data:text/html,<b>x</b>", "ftp://example.org/f", "http://example.net/b"],
    authorId: "alice",
  });
  item = (await getPublicItem(db, id))!;
});

afterEach(async () => {
  await closeTestDb(db);
});

describe("PublicItemSheet", () => {
  it("never renders the feed excerpt or the members", () => {
    const markup = render(propsOf(item));

    expect(markup).not.toContain("PRIVATE-EXCERPT");
    expect(markup).not.toContain("alice");
  });

  it("shows the title, the source, the dates, the pack and the axis linking back to the pack page", () => {
    const markup = render(propsOf(item));

    expect(markup).toMatch(/<h1[^>]*>A kept post<\/h1>/);
    expect(markup).toContain("Source feed");
    expect(markup).toContain("Published on 8 Dec 2026");
    expect(markup).toContain("Kept on 9 Dec 2026");
    expect(markup).toMatch(/data-pack="true" href="\/en\/packs\/salesforce">Salesforce</);
    expect(markup).toMatch(/data-axis="true" href="\/en\/packs\/salesforce\?axis=components">Components</);
  });

  it("links the original in a new tab without an opener", () => {
    const markup = render(propsOf(item));

    expect(markup).toMatch(/<a href="https:\/\/example.com\/kept" target="_blank" rel="noopener noreferrer"/);
    expect(markup).toContain('<span class="sr-only"> (opens in a new tab)</span>');
  });

  it("gives no link to an original that is not an http(s) address", () => {
    const markup = render(propsOf(item, { url: "javascript:alert(1)" }));

    expect(markup).not.toContain("javascript:");
    expect(markup).not.toContain("Read the original");
  });

  it("keeps the share button when the original has no link", () => {
    const share = createElement("button", null, "Share");

    expect(render(propsOf(item, { share }))).toMatch(/Read the original[^]*<button>Share<\/button>/);
    expect(render(propsOf(item, { share, url: "javascript:alert(1)" }))).toContain("<button>Share</button>");
  });

  it("shows each criterion met or not met, and the score", () => {
    const markup = render(propsOf(item));

    expect(markup).toContain("Score 4 / 6");
    expect(markup.match(/data-met="true"/g)).toHaveLength(4);
    expect(markup.match(/data-met="false"/g)).toHaveLength(2);
    expect(markup).toMatch(/data-met="false"[^]*?Criterion intention<\/span><span[^>]*>Not met</);
    expect(markup).toMatch(/data-met="true"[^]*?Criterion authorIdentity<\/span><span[^>]*>Met</);
  });

  it("shows the summary in its language, the impact with its sentence and the tags as filter links", () => {
    const markup = render(propsOf(item, { langBadge: { code: "EN", label: "Summary in English" } }));

    expect(markup).toMatch(/data-summary[^>]*lang="en"[^>]*>What changed.\nWhy it matters.</);
    expect(markup).toContain('<span class="sr-only">Summary in English</span>');
    expect(markup).toMatch(/data-impact="medium"[^>]*>Medium</);
    expect(markup).toContain("It changes the build.");
    expect(markup).toContain('href="/en/packs/salesforce?tag=lwc"');
  });

  it("renders only the http(s) cross-check links, without passing on any ranking or opener", () => {
    const markup = render(propsOf(item));

    expect(markup).toContain('<a href="https://example.org/a" rel="nofollow noopener noreferrer">https://example.org/a</a>');
    expect(markup).toContain('<a href="http://example.net/b" rel="nofollow noopener noreferrer">');
    for (const unsafe of ["javascript:", "data:", "ftp:"]) {
      expect(markup).not.toContain(unsafe);
    }
  });

  it("leaves out the links section when no link is safe", () => {
    const markup = render(propsOf(item, { links: ["javascript:alert(1)"] }));

    expect(markup).not.toContain("Cross-check links");
  });
});
