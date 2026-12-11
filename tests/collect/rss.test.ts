import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { connectors, ConnectorError, rssConnector } from "@/collect/connectors";
import type { ConnectorDeps } from "@/collect/connectors";
import { canonicalUrl } from "@/collect/normalize";
import type { SourceConfig } from "@/packs/schema";

const NOW = new Date("2026-12-08T12:00:00Z");

const source: SourceConfig = {
  id: "example-blog",
  name: "Example Blog",
  url: "https://blog.example.test/feed.xml",
  type: "rss",
  lang: "en",
  category: "press",
  method: "pull",
  owner: "someone",
  filter: "terms",
};

function fixture(name: string): string {
  return readFileSync(new URL(`../fixtures/feeds/${name}`, import.meta.url), "utf8");
}

function depsFor(fetchImpl: (url: string, init?: RequestInit) => Promise<Response>): ConnectorDeps {
  return { fetch: fetchImpl as typeof fetch, now: () => NOW };
}

function serving(body: string, status = 200): ConnectorDeps {
  return depsFor(async () => new Response(body, { status }));
}

function rssWithItems(items: string): string {
  return `<?xml version="1.0"?><rss version="2.0"><channel><title>T</title><link>https://x.test/</link><description>D</description>${items}</channel></rss>`;
}

afterEach(() => {
  vi.useRealTimers();
});

describe("rssConnector", () => {
  it("exposes the rss connector in the registry", () => {
    expect(connectors.rss).toBe(rssConnector);
  });

  it("parses RSS 2.0", async () => {
    const entries = await rssConnector(source, serving(fixture("rss2.xml")));
    expect(entries).toHaveLength(3);
    expect(entries[0]).toMatchObject({
      title: "Spring release: what changes for admins",
      url: "https://blog.example.test/posts/spring-release",
      publishedAt: new Date("2026-11-30T09:30:00Z"),
    });
    // The link is left raw: canonicalization happens in the collector.
    expect(entries[1]?.url).toBe("https://blog.example.test/posts/sandbox-refresh?utm_source=rss");
    expect(entries[2]?.excerpt).toBe("Heading Body from content:encoded.");
  });

  it("parses Atom", async () => {
    const entries = await rssConnector(source, serving(fixture("atom.xml")));
    expect(entries).toHaveLength(3);
    expect(entries[0]).toMatchObject({
      title: "Flow patterns worth knowing",
      url: "https://community.example.test/posts/flow-patterns",
      excerpt: "Three patterns for record-triggered automation.",
      publishedAt: new Date("2026-12-01T08:00:00Z"),
    });
    expect(entries[1]).toMatchObject({
      url: "https://community.example.test/posts/readiness",
      excerpt: "Everything to check before the release window.",
      publishedAt: new Date("2026-11-25T15:45:00Z"),
    });
  });

  it("parses a YouTube channel feed", async () => {
    const entries = await rssConnector(source, serving(fixture("youtube.xml")));
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      title: "Building a dashboard in ten minutes",
      url: "https://www.youtube.com/watch?v=abc123XYZ_1",
      excerpt: "A quick walkthrough of building a dashboard. Chapters and links below.",
      publishedAt: new Date("2026-12-02T15:00:00Z"),
    });
  });

  it("parses a Google Alerts feed", async () => {
    const deps: ConnectorDeps = { ...serving(fixture("google-alerts.xml")), now: () => new Date("2026-12-11T09:00:00Z") };
    const entries = await rssConnector(source, deps);
    expect(entries).toHaveLength(4);
    // Google puts the matched words in bold: the tags go, the words stay attached to their punctuation.
    expect(entries[0]?.title).toBe("L'action Salesforce recule sous l'effet de la pression vendeuse - Traders Union");
    expect(entries[1]?.title).toBe("Salesforce présente Agent Identity et Agent Memory - Brief IA");
    expect(entries[0]?.publishedAt).toEqual(new Date("2026-12-11T08:12:13Z"));
    expect(entries[0]?.excerpt).toContain("L'action Salesforce s'échange");
    // The link is a Google redirect; the collector unwraps it when it normalises the address.
    expect(entries[0]?.url).toMatch(/^https:\/\/www\.google\.com\/url\?/);
    expect(canonicalUrl(entries[0]?.url ?? "")).toBe(
      "https://tradersunion.com/fr/news/stocks/show/4652733-salesforce-drops-3-22percent-to-usd169-13",
    );
  });

  it("parses RDF and JSON Feed", async () => {
    const rdf = `<?xml version="1.0"?>
      <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/">
        <channel rdf:about="https://x.test/"><title>T</title><link>https://x.test/</link><description>D</description></channel>
        <item rdf:about="https://x.test/a"><title>RDF item</title><link>https://x.test/a</link><description>RDF text</description><dc:date>2026-11-01T10:00:00Z</dc:date></item>
      </rdf:RDF>`;
    const json = JSON.stringify({
      version: "https://jsonfeed.org/version/1.1",
      title: "T",
      items: [{ id: "1", url: "https://x.test/j", title: "JSON item", summary: "JSON text", date_published: "2026-11-02T10:00:00Z" }],
    });
    expect(await rssConnector(source, serving(rdf))).toEqual([
      { url: "https://x.test/a", title: "RDF item", excerpt: "RDF text", publishedAt: new Date("2026-11-01T10:00:00Z") },
    ]);
    expect(await rssConnector(source, serving(json))).toEqual([
      { url: "https://x.test/j", title: "JSON item", excerpt: "JSON text", publishedAt: new Date("2026-11-02T10:00:00Z") },
    ]);
  });

  it("strips HTML from the excerpt", async () => {
    const entries = await rssConnector(source, serving(fixture("rss2.xml")));
    for (const entry of entries) {
      expect(entry.excerpt).not.toContain("<");
      expect(entry.excerpt.length).toBeLessThanOrEqual(500);
    }
    expect(entries[0]?.excerpt.startsWith("The spring release is here & it brings new tooling.")).toBe(true);
    expect(entries[0]?.excerpt).not.toContain("alert");
    expect(entries[0]?.excerpt.length).toBe(500);
  });

  it("turns markup in titles into plain text", async () => {
    const xml = rssWithItems(
      "<item><title>Fish &amp;amp; &lt;b&gt;Chips&lt;/b&gt;</title><link>https://x.test/f</link></item>",
    );
    const entries = await rssConnector(source, serving(xml));
    expect(entries.map((e) => e.title)).toEqual(["Fish & Chips"]);
  });

  it("skips entries without a link or a title", async () => {
    const entries = await rssConnector(source, serving(fixture("rss2.xml")));
    expect(entries.map((e) => e.url)).not.toContain("https://blog.example.test/posts/no-title");
    expect(entries.map((e) => e.title)).not.toContain("Entry without a link");
    expect(entries.every((e) => e.url !== "" && e.title !== "")).toBe(true);
  });

  it("keeps an entry with an unreadable date, with publishedAt null", async () => {
    const entries = await rssConnector(source, serving(fixture("atom.xml")));
    const odd = entries.find((e) => e.url === "https://community.example.test/posts/odd-date");
    expect(odd).toBeDefined();
    expect(odd?.publishedAt).toBeNull();
    expect(odd?.excerpt).toBe("The date of this entry cannot be read.");
  });

  it("sorts entries newest first with undated entries last", async () => {
    const xml = rssWithItems(
      [
        "<item><title>No date</title><link>https://x.test/none</link></item>",
        "<item><title>Old</title><link>https://x.test/old</link><pubDate>Sat, 01 Aug 2026 10:00:00 GMT</pubDate></item>",
        "<item><title>New</title><link>https://x.test/new</link><pubDate>Mon, 02 Nov 2026 10:00:00 GMT</pubDate></item>",
        "<item><title>Bad date</title><link>https://x.test/bad</link><pubDate>whenever</pubDate></item>",
      ].join(""),
    );
    const entries = await rssConnector(source, serving(xml));
    expect(entries.map((e) => e.title)).toEqual(["New", "Old", "No date", "Bad date"]);
  });

  it("treats a date more than 24 hours in the future as unreadable", async () => {
    const xml = rssWithItems(
      [
        "<item><title>Soon</title><link>https://x.test/soon</link><pubDate>Wed, 09 Dec 2026 11:00:00 GMT</pubDate></item>",
        "<item><title>Far</title><link>https://x.test/far</link><pubDate>Wed, 09 Dec 2026 13:00:00 GMT</pubDate></item>",
      ].join(""),
    );
    const entries = await rssConnector(source, serving(xml));
    expect(entries.find((e) => e.title === "Soon")?.publishedAt).toEqual(new Date("2026-12-09T11:00:00Z"));
    expect(entries.find((e) => e.title === "Far")?.publishedAt).toBeNull();
  });

  it("returns the 50 newest entries, newest first", async () => {
    // 60 items with unique dates, listed in a scrambled order: item i is dated i days after 1 Oct 2026.
    const order = Array.from({ length: 60 }, (_, k) => (k * 37) % 60);
    const items = order
      .map((i) => {
        const date = new Date(Date.UTC(2026, 9, 1 + i, 10));
        return `<item><title>Item ${i}</title><link>https://x.test/${i}</link><pubDate>${date.toUTCString()}</pubDate></item>`;
      })
      .join("");
    const entries = await rssConnector(source, serving(rssWithItems(items)));
    const newest = Array.from({ length: 50 }, (_, k) => `Item ${59 - k}`);
    expect(entries.map((e) => e.title)).toEqual(newest);
  });

  it("fills the 50 entries past candidates whose title cleans to nothing", async () => {
    const markupOnly = "<item><title>&lt;br/&gt;</title><link>https://x.test/empty</link><pubDate>Wed, 04 Nov 2026 10:00:00 GMT</pubDate></item>";
    const items = Array.from({ length: 50 }, (_, i) => {
      const date = new Date(Date.UTC(2026, 9, 1 + i, 10));
      return `<item><title>Item ${i}</title><link>https://x.test/${i}</link><pubDate>${date.toUTCString()}</pubDate></item>`;
    }).join("");
    const entries = await rssConnector(source, serving(rssWithItems(markupOnly + items)));
    expect(entries).toHaveLength(50);
    expect(entries.map((e) => e.url)).not.toContain("https://x.test/empty");
    expect(entries[0]?.title).toBe("Item 49");
  });

  it("throws ConnectorError on HTTP 404", async () => {
    const error = await rssConnector(source, serving("Not found", 404)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConnectorError);
    expect((error as ConnectorError).sourceId).toBe("example-blog");
    expect((error as ConnectorError).message).toBe("HTTP 404");
  });

  it("throws ConnectorError when the body is not a feed", async () => {
    const error = await rssConnector(source, serving(fixture("not-a-feed.html"))).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConnectorError);
    expect((error as ConnectorError).sourceId).toBe("example-blog");
    expect((error as ConnectorError).message).toBe("not a feed");
  });

  it("throws ConnectorError when the request exceeds the timeout", async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    const deps = depsFor(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          signal = init?.signal ?? undefined;
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        }),
    );
    const pending = rssConnector(source, deps).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(14_999);
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const error = await pending;
    expect(error).toBeInstanceOf(ConnectorError);
    expect((error as ConnectorError).sourceId).toBe("example-blog");
    expect((error as ConnectorError).message).toBe("timeout after 15000 ms");
  });

  it("times out when fetch ignores its signal and never settles", async () => {
    vi.useFakeTimers();
    const deps = depsFor(() => new Promise<Response>(() => undefined));
    const pending = rssConnector(source, deps).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(15_000);
    const error = await pending;
    expect(error).toBeInstanceOf(ConnectorError);
    expect((error as ConnectorError).sourceId).toBe("example-blog");
    expect((error as ConnectorError).message).toBe("timeout after 15000 ms");
  });

  it("times out while the body is still streaming", async () => {
    vi.useFakeTimers();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("<?xml version=\"1.0\"?><rss"));
      },
    });
    const deps = depsFor(async () => new Response(stream, { status: 200 }));
    const pending = rssConnector(source, deps).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(14_999);
    await vi.advanceTimersByTimeAsync(1);
    const error = await pending;
    expect(error).toBeInstanceOf(ConnectorError);
    expect((error as ConnectorError).message).toBe("timeout after 15000 ms");
  });

  it("throws ConnectorError when the body is larger than 5 MB", async () => {
    const chunk = new Uint8Array(1024 * 1024).fill(32);
    let pulled = 0;
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(chunk);
      },
      cancel() {
        cancelled = true;
      },
    });
    const deps = depsFor(async () => new Response(stream, { status: 200 }));
    const error = await rssConnector(source, deps).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConnectorError);
    expect((error as ConnectorError).message).toBe("body larger than 5 MB");
    expect(cancelled).toBe(true);
    // The read stops soon after the cap instead of draining an endless stream.
    expect(pulled).toBeLessThanOrEqual(8);
  });

  it("wraps a rejected fetch in ConnectorError", async () => {
    const deps = depsFor(async () => {
      throw new TypeError("fetch failed", { cause: new Error("getaddrinfo ENOTFOUND blog.example.test") });
    });
    const error = await rssConnector(source, deps).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConnectorError);
    expect((error as ConnectorError).sourceId).toBe("example-blog");
    expect((error as ConnectorError).message).toMatch(/^network error/);
    expect((error as ConnectorError).message).toContain("ENOTFOUND");
  });

  it("error messages never contain the response body", async () => {
    const failures = [serving("secret-body-marker", 500), serving(fixture("not-a-feed.html"))];
    for (const deps of failures) {
      const error = await rssConnector(source, deps).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ConnectorError);
      expect((error as ConnectorError).message).not.toContain("secret-body-marker");
    }
  });

  it("sends the Vigie User-Agent", async () => {
    let seen: RequestInit | undefined;
    let seenUrl: string | undefined;
    const deps = depsFor(async (url, init) => {
      seenUrl = url;
      seen = init;
      return new Response(fixture("rss2.xml"), { status: 200 });
    });
    await rssConnector(source, deps);
    expect(seenUrl).toBe(source.url);
    const headers = new Headers(seen?.headers);
    expect(headers.get("user-agent")).toBe("Vigie/0.1 (+https://github.com/mat37dev/vigie)");
    expect(headers.get("accept")).toBe(
      "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5",
    );
    expect(seen?.redirect).toBe("follow");
  });
});
