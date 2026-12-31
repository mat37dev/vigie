import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MAX_RETRY_AFTER_HOURS } from "@/collect/backoff";
import {
  connectors,
  type ConnectorDeps,
  hnSearchConnector,
  NotModifiedError,
  rssConnector,
  secFilingsConnector,
  stockMoveConnector,
} from "@/collect/connectors";
import { runRefilter } from "@/collect/refilter";
import { renderReport } from "@/collect/report";
import { exitCodeFor, runCollect } from "@/collect/run";
import { syncPacks } from "@/collect/sync";
import type { Db } from "@/db/client";
import { collectRuns, items, sources, sourceStats } from "@/db/schema";
import type { Pack, SourceConfig } from "@/packs/schema";
import { listSourceRecords, sourceState } from "@/sources/health";
import recorded from "../fixtures/http/recorded.json";
import { closeTestDb, createTestDb } from "../helpers/db";
import { makePack, makeSource } from "../helpers/packs";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const NOW = new Date("2026-12-31T08:17:00Z");
const later = (hours: number) => new Date(NOW.getTime() + hours * HOUR);

type Answer = { status: number; headers: Record<string, string | undefined>; body?: string };
type Sent = { etag: string | null; since: string | null };

/** A site that answers what `answer` says, and keeps what each request asked. */
function site(answer: (sent: Sent, url: string) => Answer) {
  const requests: Sent[] = [];
  const fetchSite = (async (url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    const sent = { etag: headers.get("if-none-match"), since: headers.get("if-modified-since") };
    requests.push(sent);
    const { status, headers: given, body } = answer(sent, String(url));
    return new Response(status === 304 ? null : (body ?? ""), { status, headers: given as HeadersInit });
  }) as typeof fetch;
  return { requests, fetch: fetchSite };
}

const feed = (...titles: string[]) =>
  `<?xml version="1.0"?><rss version="2.0"><channel><title>T</title>${titles
    .map((title) => `<item><title>${title}</title><link>https://ex.com/${encodeURIComponent(title)}</link><pubDate>Wed, 30 Dec 2026 10:00:00 GMT</pubDate></item>`)
    .join("")}</channel></rss>`;

const deps = (fetchSite: typeof fetch, extra: Partial<ConnectorDeps> = {}): ConnectorDeps => ({
  fetch: fetchSite,
  now: () => NOW,
  ...extra,
});

describe("a conditional request", () => {
  const source = makeSource("a");
  const { strongEtag, weakEtag, dateOnly } = recorded;

  it.each([
    ["a strong ETag and a date", strongEtag.ok, { etag: strongEtag.ok.headers.ETag, lastModified: strongEtag.ok.headers["Last-Modified"] }],
    ["a weak ETag", weakEtag.ok, { etag: weakEtag.ok.headers.ETag, lastModified: null }],
    ["a date alone", dateOnly.ok, { etag: null, lastModified: dateOnly.ok.headers["Last-Modified"] }],
  ])("gives back %s as the site wrote them, and sends them the next time", async (_, ok, validators) => {
    const { requests, fetch } = site(() => ({ ...ok, body: feed("LWC") }));
    const first = await rssConnector(source, deps(fetch));
    expect(first.validators).toEqual(validators);

    await rssConnector(source, deps(fetch, { validators: first.validators }));
    expect(requests).toEqual([
      { etag: null, since: null },
      { etag: validators.etag, since: validators.lastModified },
    ]);
  });

  it("answered 304 is told apart from a failure", async () => {
    const { fetch } = site(() => weakEtag.notModified);
    const validators = { etag: weakEtag.ok.headers.ETag, lastModified: null };
    await expect(rssConnector(source, deps(fetch, { validators }))).rejects.toBeInstanceOf(NotModifiedError);
  });

  it("a 304 nobody asked for is a failure: there is nothing to go back to", async () => {
    const { fetch } = site(() => weakEtag.notModified);
    await expect(rssConnector(source, deps(fetch))).rejects.toThrow("HTTP 304");
    const nothing = { etag: null, lastModified: null };
    await expect(rssConnector(source, deps(fetch, { validators: nothing }))).rejects.toThrow("HTTP 304");
  });

  it("does not keep an ETag of an absurd length", async () => {
    const { fetch } = site(() => ({ status: 200, headers: { ETag: `"${"x".repeat(5000)}"` }, body: feed("LWC") }));
    expect((await rssConnector(source, deps(fetch))).validators).toEqual({ etag: null, lastModified: null });
  });

  it("is made for filings and searches too, but not for share prices, whose reading depends on the time", async () => {
    const base = { name: "S", lang: "en", category: "press", method: "pull", owner: "octocat", filter: "all" } as const;
    const sec: SourceConfig = { ...base, id: "sec", type: "sec-filings", cik: "0001108524", forms: ["8-K"] };
    const hn: SourceConfig = { ...base, id: "hn", type: "hn-search", query: "lwc" };
    const stock: SourceConfig = { ...base, id: "crm", type: "stock-move", symbol: "CRM", threshold: 5 };
    const fixture = (name: string) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8");
    const validators = { etag: '"v1"', lastModified: null };
    const { requests, fetch } = site((sent) =>
      sent.etag ? { status: 304, headers: {} } : { status: 200, headers: { ETag: '"v1"' }, body: fixture("quotes/crm-chart.json") },
    );
    const extra = { validators, env: { SEC_CONTACT: "https://example.org/contact" } };

    await expect(secFilingsConnector(sec, deps(fetch, extra))).rejects.toBeInstanceOf(NotModifiedError);
    await expect(hnSearchConnector(hn, deps(fetch, extra))).rejects.toBeInstanceOf(NotModifiedError);
    const prices = await stockMoveConnector(stock, deps(fetch, extra));
    expect(prices.validators).toBeUndefined();
    expect(requests.map((sent) => sent.etag)).toEqual(['"v1"', '"v1"', null]);
  });
});

describe("a collection with conditional requests", () => {
  let db: Db;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await closeTestDb(db);
  });

  async function collect(packs: Pack[], fetchSite: typeof fetch, now: Date, on: Db = db) {
    await syncPacks(db, packs, now);
    return runCollect(on, packs, { connectors, fetch: fetchSite, now: () => now });
  }

  const row = async (id = "sf/a") => (await db.select().from(sources).where(eq(sources.id, id)))[0];
  const states = async () =>
    Object.fromEntries((await db.select().from(items)).map((item) => [item.title, item.state]));

  /** A site whose feed has a version: it answers 304 to who already has it. */
  function versioned(content: { version: string; body: string }) {
    return site((sent) =>
      sent.etag === content.version
        ? { status: 304, headers: { ETag: content.version } }
        : { status: 200, headers: { ETag: content.version }, body: content.body },
    );
  }

  const pack = (terms = ["lwc"], source = {}) => [makePack("sf", [makeSource("a", source)], terms)];

  it("counts a 304 as a success with no entry", async () => {
    const { requests, fetch } = versioned({ version: '"1"', body: feed("LWC one", "Other") });
    await collect(pack(), fetch, NOW);
    const report = await collect(pack(), fetch, later(4));

    expect(requests.map((sent) => sent.etag)).toEqual([null, '"1"']);
    expect(report.sources).toMatchObject([
      { status: "ok", notModified: true, fetched: 0, inserted: 0, filtered: 0, duplicates: 0, known: 0, tooOld: 0, dropped: 0 },
    ]);
    expect(await row()).toMatchObject({
      etag: '"1"',
      lastStatus: "ok",
      lastError: null,
      lastRunAt: later(4),
      lastSuccessAt: later(4),
      consecutiveFailures: 0,
    });
    expect(await db.select().from(sourceStats)).toMatchObject([{ newCount: 1, filteredCount: 1, duplicateCount: 0 }]);
    expect((await db.select().from(collectRuns)).at(-1)).toMatchObject({ sourcesOk: 1, sourcesFailed: 0, itemsNew: 0 });
    expect(exitCodeFor(report)).toBe(0);
  });

  it("reads the feed again, and keeps its new version, when it changed", async () => {
    const content = { version: '"1"', body: feed("LWC one") };
    const { fetch } = versioned(content);
    await collect(pack(), fetch, NOW);
    Object.assign(content, { version: '"2"', body: feed("LWC one", "LWC two") });
    const report = await collect(pack(), fetch, later(4));

    expect(report.sources[0]).toMatchObject({ fetched: 2, inserted: 1, known: 1 });
    expect(report.sources[0].notModified).toBeUndefined();
    expect((await row()).etag).toBe('"2"');
  });

  it("forgets the version of a site that stops giving one", async () => {
    let headers: Record<string, string> = { ETag: '"1"' };
    const { requests, fetch } = site(() => ({ status: 200, headers, body: feed("LWC one") }));
    await collect(pack(), fetch, NOW);
    headers = {};
    await collect(pack(), fetch, later(4));
    await collect(pack(), fetch, later(8));

    expect(requests.map((sent) => sent.etag)).toEqual([null, '"1"', null]);
  });

  it("keeps no version when the items could not be stored, so the next run reads them", async () => {
    const { requests, fetch } = versioned({ version: '"1"', body: feed("LWC one") });
    const broken = new Proxy(db, {
      get(target, property, receiver) {
        if (property === "transaction") return () => Promise.reject(new Error("write refused"));
        return Reflect.get(target, property, receiver);
      },
    });
    const failed = await collect(pack(), fetch, NOW, broken);
    expect(failed.sources[0]).toMatchObject({ status: "error", error: "write refused" });
    expect(await row()).toMatchObject({ etag: null, lastModified: null });

    await collect(pack(), fetch, later(4));
    expect(requests.map((sent) => sent.etag)).toEqual([null, null]);
    expect(await states()).toEqual({ "LWC one": "new" });
  });

  it("keeps the version of the last feed it read through a failure", async () => {
    const content = { version: '"1"', body: feed("LWC one") };
    let down = false;
    const { fetch: up } = versioned(content);
    const flaky = ((...args: Parameters<typeof fetch>) =>
      down ? Promise.resolve(new Response("", { status: 500 })) : up(...args)) as typeof fetch;
    await collect(pack(), flaky, NOW);
    down = true;
    await collect(pack(), flaky, later(4));
    expect(await row()).toMatchObject({ etag: '"1"', lastStatus: "error" });
    down = false;
    expect((await collect(pack(), flaky, later(8))).sources[0]).toMatchObject({ status: "ok", notModified: true });
  });

  it.each([
    ["the terms of the pack change", pack(["lwc", "other"])],
    ["the source lets everything in", pack(["lwc"], { filter: "all" })],
  ])("takes back what was set aside when %s, though the feed did not change", async (_, changed) => {
    const { requests, fetch } = versioned({ version: '"1"', body: feed("LWC one", "Other") });
    await collect(pack(), fetch, NOW);
    expect(await states()).toEqual({ "LWC one": "new", Other: "filtered" });

    await collect(changed, fetch, later(4));
    expect(await states()).toEqual({ "LWC one": "new", Other: "new" });
    // Once read with the new settings, the feed is asked for conditionally again.
    await collect(changed, fetch, later(8));
    expect(requests.map((sent) => sent.etag)).toEqual([null, null, '"1"']);
  });

  it.each([
    ["the pack", (exclude?: string[]) => [{ ...pack()[0], config: { ...pack()[0].config, exclude } }]],
    ["the source", (exclude?: string[]) => pack(["lwc"], { exclude })],
  ])("takes back what an exclusion of %s set aside once it is gone", async (_, withExclude) => {
    const { fetch } = versioned({ version: '"1"', body: feed("LWC one", "LWC sponsored") });
    await collect(withExclude(["sponsored"]), fetch, NOW);
    expect(await states()).toEqual({ "LWC one": "new", "LWC sponsored": "filtered" });
    await collect(withExclude(), fetch, later(4));
    expect(await states()).toEqual({ "LWC one": "new", "LWC sponsored": "new" });
  });

  it("does not read a feed again for a change that decides nothing, such as a readjustment note", async () => {
    const { requests, fetch } = versioned({ version: '"1"', body: feed("LWC one") });
    await collect(pack(), fetch, NOW);
    const [noted] = pack();
    noted.config.readjusted = "2026-12-31";
    await collect([noted], fetch, later(4));
    expect(requests.at(-1)?.etag).toBe('"1"');
  });

  it("sends no version of the former address of a source", async () => {
    const { requests, fetch } = versioned({ version: '"1"', body: feed("LWC one") });
    await collect(pack(), fetch, NOW);
    await collect(pack(["lwc"], { url: "https://a.example.com/new.xml" }), fetch, later(4));
    expect(requests.at(-1)).toEqual({ etag: null, since: null });
  });

  it("lets another source bring back what a refilter set aside", async () => {
    // Both sources give the link; the first one now excludes it, the second does not.
    const both = (exclude?: string[]) => [makePack("sf", [makeSource("a", { exclude }), makeSource("b")])];
    const { fetch } = versioned({ version: '"1"', body: feed("LWC sponsored") });
    await collect(both(), fetch, NOW);
    const [item] = await db.select().from(items);
    await db.update(items).set({ sourceId: "sf/a", alsoSeenIn: ["sf/b"] }).where(eq(items.id, item.id));

    const excluding = both(["sponsored"]);
    await collect(excluding, fetch, later(4));
    await runRefilter(db, excluding[0], true);
    expect(await states()).toEqual({ "LWC sponsored": "filtered" });

    await collect(excluding, fetch, later(8));
    expect(await states()).toEqual({ "LWC sponsored": "new" });
  });

  it("reads every feed in full at the first run of a day, whatever the site says", async () => {
    // A site that answers 304 for ever, even once its feed changed.
    const { requests, fetch } = site((sent) =>
      sent.etag
        ? { status: 304, headers: {} }
        : { status: 200, headers: { ETag: '"stuck"' }, body: feed(...requests.map((_, index) => `LWC ${index}`)) },
    );
    for (const hours of [0, 4, 8, 12, 24, 28]) await collect(pack(), fetch, later(hours));
    expect(requests.map((sent) => sent.etag !== null)).toEqual([false, true, true, true, false, true]);
    expect(Object.keys(await states())).toHaveLength(5);
  });

  it("measures the age limit from a 304, as from any other reading of the same feed", async () => {
    const content = { version: '"1"', body: feed("LWC one") };
    const { fetch } = versioned(content);
    await collect(pack(), fetch, NOW);
    await collect(pack(), fetch, later(4));
    const old = (at: Date) =>
      `<rss version="2.0"><channel><title>T</title><item><title>LWC ${at.getTime()}</title><link>https://ex.com/${at.getTime()}</link><pubDate>${at.toUTCString()}</pubDate></item></channel></rss>`;
    // Within the 14 days before the first reading, but not before the 304.
    Object.assign(content, { version: '"2"', body: old(later(2 - 14 * 24)) });
    expect((await collect(pack(), fetch, later(8))).sources[0]).toMatchObject({ inserted: 0, tooOld: 1 });
  });

  describe("asked to wait", () => {
    const { tooManyRequests, unavailable } = recorded;

    it.each([
      ["429 with a delay", tooManyRequests, "HTTP 429", new Date(NOW.getTime() + 10 * MINUTE)],
      ["503 with a date", unavailable, "HTTP 503", new Date("2026-12-31T09:00:00Z")],
    ])("by a %s, leaves the source alone until then", async (_, refusal, message, until) => {
      let refusing = false;
      const content = feed("LWC one");
      const { requests, fetch } = site(() =>
        refusing ? refusal : { status: 200, headers: { ETag: '"1"' }, body: content },
      );
      const start = new Date(NOW.getTime() - HOUR);
      await collect(pack(), fetch, start);
      refusing = true;

      const asked = await collect(pack(), fetch, NOW);
      expect(asked.sources).toMatchObject([{ status: "postponed", fetched: 0 }]);
      expect(asked.sources[0].error).toContain(message);
      expect(await row()).toMatchObject({
        lastStatus: "postponed",
        lastError: message,
        lastRunAt: NOW,
        lastSuccessAt: start,
        retryAt: until,
        etag: '"1"',
      });
      expect((await db.select().from(collectRuns)).at(-1)).toMatchObject({ sourcesOk: 0, sourcesFailed: 0 });

      // Before that time it is not asked, and nothing is written about it.
      refusing = false;
      const before = await row();
      const waiting = await collect(pack(), fetch, new Date(until.getTime() - 1));
      expect(waiting.sources).toMatchObject([{ status: "postponed" }]);
      expect(requests).toHaveLength(2);
      expect(await row()).toEqual(before);

      const back = await collect(pack(), fetch, until);
      expect(back.sources).toMatchObject([{ status: "ok" }]);
      expect(await row()).toMatchObject({ lastStatus: "ok", retryAt: null, consecutiveFailures: 0 });
    });

    it.each([["no header"], ["0"], ["-60"], ["soon"], ["Wed, 30 Dec 2026 10:00:00 GMT"]])(
      "with an unusable Retry-After (%s), is a failure like any other",
      async (value) => {
        const { fetch } = site(() => ({ status: 503, headers: value === "no header" ? {} : { "Retry-After": value } }));
        const report = await collect(pack(), fetch, NOW);
        expect(report.sources).toMatchObject([{ status: "error", error: "HTTP 503" }]);
        expect(await row()).toMatchObject({ lastStatus: "error", retryAt: null, consecutiveFailures: 1 });
      },
    );

    it("by another status than 429 and 503, is a failure too", async () => {
      const { fetch } = site(() => ({ status: 500, headers: { "Retry-After": "600" } }));
      expect((await collect(pack(), fetch, NOW)).sources).toMatchObject([{ status: "error", error: "HTTP 500" }]);
    });

    it("for days, waits two hours at most, so that the next planned run asks again", async () => {
      const { requests, fetch } = site(() =>
        requests.length === 1
          ? { status: 503, headers: { "Retry-After": "604800" } }
          : { status: 200, headers: {}, body: feed("LWC one") },
      );
      await collect(pack(), fetch, NOW);
      expect((await row()).retryAt).toEqual(later(MAX_RETRY_AFTER_HOURS));
      expect((await collect(pack(), fetch, later(4))).sources).toMatchObject([{ status: "ok", inserted: 1 }]);
    });

    it("is forgotten when the address changes, and tried at once", async () => {
      const { fetch } = site((_, url) =>
        url.includes("new.xml") ? { status: 200, headers: {}, body: feed("LWC one") } : tooManyRequests,
      );
      await collect(pack(), fetch, NOW);
      const moved = pack(["lwc"], { url: "https://a.example.com/new.xml" });
      expect((await collect(moved, fetch, new Date(NOW.getTime() + MINUTE))).sources).toMatchObject([{ status: "ok" }]);
    });

    it("at every run, ends up flagged as down: it is not read, whatever the reason", async () => {
      const { fetch } = site(() => tooManyRequests);
      const kinds: string[] = [];
      for (const hours of [0, 4, 24, 44, 52]) {
        await collect(pack(), fetch, later(hours));
        const [record] = await listSourceRecords(db, ["sf"]);
        kinds.push(sourceState(record, later(hours)).kind);
      }
      expect(kinds).toEqual(["postponed", "postponed", "postponed", "postponed", "down"]);
    });

    it("is written apart in the report", async () => {
      const { fetch } = site((_, url) =>
        url.includes("a.example") ? tooManyRequests : { status: 200, headers: {}, body: feed("LWC one") },
      );
      const text = renderReport(await collect([makePack("sf", [makeSource("a"), makeSource("b")])], fetch, NOW), "text");
      expect(text).toMatch(/^sf\/a +postponed .*HTTP 429, not tried again before 2026-12-31 08:27 UTC$/m);
      expect(text).toContain("2 sources: 1 ok, 0 failed, 1 postponed; fetched 1");
    });
  });
});
