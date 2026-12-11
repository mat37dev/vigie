import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { connectors, ConnectorError, hnSearchConnector, type ConnectorDeps } from "@/collect/connectors";
import { hnItemUrl } from "@/collect/connectors/hn-search";
import type { SourceConfig } from "@/packs/schema";

const recorded = readFileSync(new URL("../fixtures/hn/web-design.json", import.meta.url), "utf8");

const source: SourceConfig = {
  id: "hn-web-design",
  name: 'Hacker News search: "web design"',
  type: "hn-search",
  query: '"web design"',
  lang: "en",
  category: "communities",
  method: "pull",
  owner: "octocat",
  filter: "terms",
};

function serving(body: string, status = 200) {
  const requests: { url: string; headers: Record<string, string> }[] = [];
  const deps: ConnectorDeps = {
    fetch: (async (url: string, init?: RequestInit) => {
      requests.push({ url, headers: init?.headers as Record<string, string> });
      return new Response(body, { status });
    }) as typeof fetch,
    now: () => new Date("2026-12-03T12:00:00Z"),
  };
  return { deps, requests };
}

describe("hnSearchConnector", () => {
  it("is the connector of the hn-search sources", () => {
    expect(connectors["hn-search"]).toBe(hnSearchConnector);
  });

  it("asks the search service for the newest stories of the query, without typo tolerance", async () => {
    const { deps, requests } = serving(recorded);
    await hnSearchConnector(source, deps);

    const url = new URL(requests[0].url);
    expect(url.origin + url.pathname).toBe("https://hn.algolia.com/api/v1/search_by_date");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      query: '"web design"',
      tags: "story",
      hitsPerPage: "50",
      typoTolerance: "false",
      advancedSyntax: "true",
    });
    expect(requests[0].headers.Accept).toBe("application/json");
  });

  it("keeps only stories with enough points when the source asks for it", async () => {
    const { deps, requests } = serving(recorded);
    await hnSearchConnector({ ...source, query: "Figma", points: 20 }, deps);

    expect(new URL(requests[0].url).searchParams.get("numericFilters")).toBe("points>=20");
  });

  it("turns each story into an entry, newest first, with its own link", async () => {
    const { entries, dropped } = await hnSearchConnector(source, serving(recorded).deps);

    expect(dropped).toBe(2);
    expect(entries.map((entry) => entry.url)).toEqual([
      hnItemUrl("46100001"),
      "https://interwebs-intermaps.com/",
      "https://fedscoop.com/wp-content/uploads/sites/5/2026/09/Copy-of-USWDS-Open-Letter-for-publication.pdf",
      "https://www.nextgov.com/digital-government/2026/10/technologists-create-trustworthy-copy-gsa-web-design-system-amid-ai-driven-takeover/416368/",
    ]);
    expect(entries[1]).toEqual({
      url: "https://interwebs-intermaps.com/",
      title: "Interwebs Intermaps – an art-history-style map of web design, 1991–2026",
      excerpt: "",
      publishedAt: new Date("2026-12-02T12:17:44Z"),
    });
  });

  it("links a story without a link to its discussion, with its text as the excerpt", async () => {
    const { entries } = await hnSearchConnector(source, serving(recorded).deps);

    expect(entries[0]).toEqual({
      url: "https://news.ycombinator.com/item?id=46100001",
      title: "Ask HN: How do you hand off a web design to developers?",
      excerpt: "We use Figma & Storybook. What works for you?",
      publishedAt: new Date("2026-12-02T15:00:00Z"),
    });
  });

  it("falls back on the ISO date, and leaves a story undated when it has none", async () => {
    const body = JSON.stringify({
      hits: [
        { objectID: "1", title: "Dated by text", url: "https://example.com/a", created_at: "2026-12-01T08:00:00Z" },
        { objectID: "2", title: "Undated", url: "https://example.com/b" },
      ],
    });
    const { entries } = await hnSearchConnector(source, serving(body).deps);

    expect(entries.map((entry) => entry.publishedAt)).toEqual([new Date("2026-12-01T08:00:00Z"), null]);
  });

  it("does not take a link that is not http(s)", async () => {
    const body = JSON.stringify({ hits: [{ objectID: "7", title: "Odd", url: "javascript:alert(1)", created_at_i: 1 }] });
    const { entries } = await hnSearchConnector(source, serving(body).deps);

    expect(entries[0].url).toBe(hnItemUrl("7"));
  });

  it("reports an answer that is not a search answer, and an HTTP error", async () => {
    await expect(hnSearchConnector(source, serving("<html>busy</html>").deps)).rejects.toThrow(
      new ConnectorError(source.id, "not a search answer"),
    );
    await expect(hnSearchConnector(source, serving(JSON.stringify({ message: "x" })).deps)).rejects.toThrow("not a search answer");
    await expect(hnSearchConnector(source, serving("", 502).deps)).rejects.toThrow("HTTP 502");
  });

  it("refuses a source of another type", async () => {
    await expect(
      hnSearchConnector({ ...source, type: "rss", url: "https://example.com/feed" } as SourceConfig, serving(recorded).deps),
    ).rejects.toThrow("not an hn-search source: rss");
  });
});
