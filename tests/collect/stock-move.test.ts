import { readFileSync } from "node:fs";
import { desc } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { checkPack } from "@/collect/check";
import { connectors, ConnectorError, stockMoveConnector } from "@/collect/connectors";
import type { ConnectorDeps } from "@/collect/connectors";
import { newYorkClose, newYorkDay, quotePageUrl } from "@/collect/connectors/stock-move";
import { canonicalUrl } from "@/collect/normalize";
import { runCollect } from "@/collect/run";
import { syncPacks } from "@/collect/sync";
import { items } from "@/db/schema";
import type { StockMoveSourceConfig } from "@/packs/schema";
import { closeTestDb, createTestDb } from "../helpers/db";
import { makePack } from "../helpers/packs";

/**
 * Salesforce's daily chart for the last month as Yahoo served it on 2026-12-09 at 20:19 UTC, during the
 * session: its last bar (2026-12-09) is not a close yet. Thanksgiving, 2026-11-26, has no bar.
 */
const recorded = readFileSync(new URL("../fixtures/quotes/crm-chart.json", import.meta.url), "utf8");
const DURING_SESSION = new Date("2026-12-09T20:19:00Z");
const AFTER_CLOSE = new Date("2026-12-09T21:30:00Z");

const source: StockMoveSourceConfig = {
  id: "crm-moves",
  name: "Salesforce share",
  type: "stock-move",
  symbol: "CRM",
  threshold: 4,
  lang: "en",
  category: "official",
  method: "pull",
  owner: "someone",
  filter: "all",
};

type Call = { url: string; init?: RequestInit };

function serving(body: string, now: Date = DURING_SESSION, status = 200) {
  const calls: Call[] = [];
  const deps: ConnectorDeps = {
    fetch: (async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return new Response(body, { status });
    }) as typeof fetch,
    now: () => now,
  };
  return { deps, calls };
}

/** A chart answer with one bar per `[day, close]`, each stamped at the opening of the session, as Yahoo does. */
function chart(bars: [string, number | null | string][], meta: Record<string, unknown> = {}): string {
  const opening = (day: string) => (newYorkClose(day).getTime() - 6.5 * 60 * 60 * 1000) / 1000;
  return JSON.stringify({
    chart: {
      result: [
        {
          meta: { symbol: "CRM", exchangeTimezoneName: "America/New_York", priceHint: 2, ...meta },
          timestamp: bars.map(([day]) => opening(day)),
          indicators: { quote: [{ close: bars.map(([, close]) => close) }] },
        },
      ],
      error: null,
    },
  });
}

async function moves(body: string, overrides: Partial<StockMoveSourceConfig> = {}, now = DURING_SESSION) {
  const result = await stockMoveConnector({ ...source, ...overrides }, serving(body, now).deps);
  expect(result.dropped).toBe(0);
  return result.entries;
}

describe("stockMoveConnector", () => {
  it("is the connector of the stock-move type", () => {
    expect(connectors["stock-move"]).toBe(stockMoveConnector);
  });

  it("turns each move at or beyond the threshold into an entry, newest first", async () => {
    expect(await moves(recorded)).toEqual([
      {
        title: "CRM −4.9 % on 2026-12-03",
        url: "https://finance.yahoo.com/quote/CRM/history?d=2026-12-03",
        excerpt: "Close 182.88 (previous 192.37)",
        publishedAt: new Date("2026-12-03T21:00:00Z"),
        format: "market",
      },
      {
        title: "CRM +4.2 % on 2026-11-24",
        url: "https://finance.yahoo.com/quote/CRM/history?d=2026-11-24",
        excerpt: "Close 193.26 (previous 185.46)",
        publishedAt: new Date("2026-11-24T21:00:00Z"),
        format: "market",
      },
    ]);
  });

  it("gives nothing when no day moved enough", async () => {
    expect(await moves(recorded, { threshold: 5 })).toEqual([]);
  });

  it("leaves out the session in progress, and takes it once it is over", async () => {
    const after = await moves(recorded, {}, AFTER_CLOSE);

    // The new day pushes the oldest move out of the ten trading days looked at.
    expect(after.map((entry) => entry.title)).toEqual(["CRM −4.7 % on 2026-12-09", "CRM −4.9 % on 2026-12-03"]);
    expect(after[0]).toMatchObject({ excerpt: "Close 174.69 (previous 183.38)" });
  });

  it("compares a day after a holiday with the last close before it", async () => {
    const entries = await moves(recorded, { threshold: 0.5 });

    expect(entries.find((entry) => entry.title.endsWith("on 2026-11-27"))).toEqual({
      title: "CRM +0.5 % on 2026-11-27",
      url: "https://finance.yahoo.com/quote/CRM/history?d=2026-11-27",
      excerpt: "Close 198.21 (previous 197.21)",
      publishedAt: new Date("2026-11-27T21:00:00Z"),
      format: "market",
    });
  });

  it("takes a move exactly at the threshold, in both directions, and not one just below", async () => {
    const body = chart([
      ["2026-12-01", 100],
      ["2026-12-02", 105],
      ["2026-12-03", 99.75],
      ["2026-12-04", 104.73],
    ]);
    // 105 is +5 %, 99.75 is -5 %, 104.73 is +4.99 %.
    expect((await moves(body, { threshold: 5 })).map((entry) => entry.title)).toEqual([
      "CRM −5.0 % on 2026-12-03",
      "CRM +5.0 % on 2026-12-02",
    ]);

    // In floating point, 9.45 / 9 - 1 is 0.0499999... and 2.85 / 3 - 1 is -0.0499999...: still exactly 5 %.
    const rounded = chart([
      ["2026-12-04", 9],
      ["2026-12-07", 9.45],
      ["2026-12-08", 3],
      ["2026-12-09", 2.85],
    ]);
    expect((await moves(rounded, { threshold: 5 }, AFTER_CLOSE)).map((entry) => entry.title)).toEqual([
      "CRM −5.0 % on 2026-12-09",
      "CRM −68.3 % on 2026-12-08",
      "CRM +5.0 % on 2026-12-07",
    ]);
  });

  it("skips days without a usable close and compares with the previous available one", async () => {
    const body = chart([
      ["2026-12-01", 100],
      ["2026-12-02", null],
      ["2026-12-03", "n/a"],
      ["2026-12-04", 0],
      ["2026-12-07", 110],
    ]);

    expect(await moves(body, { threshold: 5 })).toMatchObject([
      { title: "CRM +10.0 % on 2026-12-07", excerpt: "Close 110.00 (previous 100.00)" },
    ]);
  });

  it("looks at the last ten trading days only", async () => {
    const days = ["11-23", "11-24", "11-25", "11-27", "11-30", "12-01", "12-02", "12-03", "12-04", "12-07", "12-08"];
    // Every day moves by 10 %, alternately up and down.
    const body = chart(days.map((day, index) => [`2026-${day}`, index % 2 === 0 ? 100 : 110]));
    const entries = await moves(body, { threshold: 5 });

    expect(entries).toHaveLength(10);
    expect(entries.at(-1)?.title).toBe("CRM +10.0 % on 2026-11-24");

    const longer = chart([["2026-11-20", 120], ...days.map((day, index): [string, number] => [`2026-${day}`, index % 2 === 0 ? 100 : 110])]);
    expect(await moves(longer, { threshold: 5 })).toEqual(entries);
  });

  it("dates a move at 16:00 in New York, in winter and in summer", async () => {
    const body = chart([
      ["2026-07-01", 100],
      ["2026-07-02", 120],
    ]);

    expect((await moves(body, { threshold: 5 }))[0].publishedAt).toEqual(new Date("2026-07-02T20:00:00Z"));
    expect(newYorkClose("2026-12-08")).toEqual(new Date("2026-12-08T21:00:00Z"));
    expect(newYorkClose("2026-03-09")).toEqual(new Date("2026-03-09T20:00:00Z"));
    expect(newYorkDay(new Date("2026-12-09T03:00:00Z"))).toBe("2026-12-08");
  });

  it("gives each day its own canonical address", () => {
    expect(canonicalUrl(quotePageUrl("BRK-B", "2026-12-08"))).toBe("https://finance.yahoo.com/quote/BRK-B/history?d=2026-12-08");
    expect(canonicalUrl(quotePageUrl("BRK-B", "2026-12-08"))).not.toBe(canonicalUrl(quotePageUrl("BRK-B", "2026-12-09")));
  });

  it("gives nothing, without failing, for too few closes", async () => {
    expect(await moves(chart([]))).toEqual([]);
    expect(await moves(chart([["2026-12-08", 100]]))).toEqual([]);
    expect(await moves(JSON.stringify({ chart: { result: [{ meta: {} }], error: null } }))).toEqual([]);
  });

  it("uses the decimals Yahoo gives for the share", async () => {
    const body = chart(
      [
        ["2026-12-07", 0.5],
        ["2026-12-08", 0.5625],
      ],
      { priceHint: 4 },
    );

    expect(await moves(body, { threshold: 5 })).toMatchObject([{ excerpt: "Close 0.5625 (previous 0.5000)" }]);
  });

  it("asks the chart service once for the symbol, as Vigie", async () => {
    const { deps, calls } = serving(recorded);
    await stockMoveConnector({ ...source, symbol: "BRK-B" }, deps);

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://query1.finance.yahoo.com/v8/finance/chart/BRK-B?range=1mo&interval=1d");
    const headers = calls[0].init?.headers as Record<string, string>;
    expect(headers["User-Agent"]).toMatch(/^Vigie\//);
    expect(headers.Accept).toBe("application/json");
  });

  it("reports a missing quote", async () => {
    const notFound = JSON.stringify({ chart: { result: null, error: { code: "Not Found", description: "No data found" } } });

    await expect(stockMoveConnector(source, serving(notFound, DURING_SESSION, 404).deps)).rejects.toThrow(
      "HTTP 404 (no quote for this symbol)",
    );
    await expect(moves(notFound)).rejects.toThrow("no quote for this symbol");
    await expect(moves(JSON.stringify({ chart: { result: [], error: null } }))).rejects.toThrow("no quote for this symbol");
  });

  it("reports malformed data", async () => {
    for (const body of ["Date,Open,High,Low,Close\n2026-12-08,1,2,3", "{}", JSON.stringify({ chart: { result: "x" } })]) {
      const error = await moves(body).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConnectorError);
      expect((error as ConnectorError).message).toBe("not a quote series");
      expect((error as ConnectorError).sourceId).toBe("crm-moves");
    }
  });

  it("refuses a share listed outside the US", async () => {
    const body = chart(
      [
        ["2026-12-07", 100],
        ["2026-12-08", 120],
      ],
      { exchangeTimezoneName: "Europe/Paris" },
    );

    await expect(moves(body)).rejects.toThrow("not a US listing (exchange time zone Europe/Paris)");
  });
});

describe("collecting a stock-move source", () => {
  it("stores each day's move once across runs, within the age limit", async () => {
    const db = await createTestDb();
    try {
      const pack = makePack("crm", [source]);
      const fetchRecorded = (async () => new Response(recorded)) as typeof fetch;
      await syncPacks(db, [pack], DURING_SESSION);

      const first = await runCollect(db, [pack], { connectors, fetch: fetchRecorded, now: () => DURING_SESSION });
      // On a first run, the move of 2026-11-24 is more than 14 days old.
      expect(first.sources[0]).toMatchObject({ status: "ok", fetched: 2, inserted: 1, duplicates: 0, tooOld: 1 });

      const second = await runCollect(db, [pack], { connectors, fetch: fetchRecorded, now: () => AFTER_CLOSE });
      expect(second.sources[0]).toMatchObject({ status: "ok", fetched: 2, inserted: 1, duplicates: 0, known: 1, tooOld: 0 });

      const stored = await db.select({ title: items.title, url: items.url }).from(items).orderBy(desc(items.publishedAt));
      expect(stored).toEqual([
        { title: "CRM −4.7 % on 2026-12-09", url: "https://finance.yahoo.com/quote/CRM/history?d=2026-12-09" },
        { title: "CRM −4.9 % on 2026-12-03", url: "https://finance.yahoo.com/quote/CRM/history?d=2026-12-03" },
      ]);
    } finally {
      await closeTestDb(db);
    }
  });
});

describe("packs:check with a stock-move source", () => {
  it("reports the moves like the entries of a feed, and a missing quote as an error", async () => {
    const pack = makePack("crm", [source, { ...source, id: "unknown", symbol: "ZZZZ" }]);
    const fetchBySymbol = (async (url: string) =>
      url.includes("/ZZZZ?") ? new Response("{}", { status: 404 }) : new Response(recorded)) as typeof fetch;

    const rows = await checkPack(pack, { connectors, fetch: fetchBySymbol, now: () => DURING_SESSION });

    expect(
      rows.map(({ status, error, entries, newest, newItems, filtered, tooOld, dropped }) => ({
        status,
        error,
        entries,
        newest,
        newItems,
        filtered,
        tooOld,
        dropped,
      })),
    ).toEqual([
      // As in the first run above, the move of 2026-11-24 is more than 14 days old.
      {
        status: "ok",
        error: undefined,
        entries: 2,
        newest: new Date("2026-12-03T21:00:00Z"),
        newItems: 1,
        filtered: 0,
        tooOld: 1,
        dropped: 0,
      },
      {
        status: "error",
        error: "HTTP 404 (no quote for this symbol)",
        entries: 0,
        newest: null,
        newItems: 0,
        filtered: 0,
        tooOld: 0,
        dropped: 0,
      },
    ]);
  });
});
