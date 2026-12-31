import { z } from "zod";
import { type StockMoveSourceConfig, stockChartUrl } from "@/packs/schema";
import { type Connector, ConnectorError, download, type RawEntry, USER_AGENT } from "./http";

/** Trading days looked at per run: enough to catch up after a few failed runs, few enough to stay cheap. */
export const STOCK_MOVE_DAYS = 10;

const NEW_YORK = "America/New_York";
// A move computed from two rounded prices can land a hair below a threshold it meets exactly (5.000 as 4.9999...).
const EPSILON = 1e-9;
// The real minus sign, so that a fall reads "−3.2 %" and not "-3.2 %".
const MINUS = "−";

const series = z.array(z.unknown());

/** The part of the chart answer that is read: one result, with parallel timestamps and closes. */
const chartSchema = z.object({
  chart: z.object({
    result: z
      .array(
        z.object({
          meta: z
            .object({ exchangeTimezoneName: z.string().optional(), priceHint: z.number().optional() })
            .optional(),
          timestamp: series.optional(),
          indicators: z.object({ quote: z.array(z.object({ close: series.optional() })) }).optional(),
        }),
      )
      .nullable(),
  }),
});

type Close = { day: string; close: number };

const dayFormat = new Intl.DateTimeFormat("en-CA", { timeZone: NEW_YORK, year: "numeric", month: "2-digit", day: "2-digit" });
const hourFormat = new Intl.DateTimeFormat("en-US", { timeZone: NEW_YORK, hour: "numeric", hourCycle: "h23" });

/** The trading day of an instant, in New York, as `YYYY-MM-DD` (the Canadian English format is the ISO one). */
export function newYorkDay(instant: Date): string {
  return dayFormat.format(instant);
}

/** The regular close of a trading day, 16:00 in New York: 20:00 or 21:00 UTC, depending on daylight saving time. */
export function newYorkClose(day: string): Date {
  const [year, month, date] = day.split("-").map(Number);
  const summer = new Date(Date.UTC(year, month - 1, date, 20));
  return Number(hourFormat.format(summer)) === 16 ? summer : new Date(Date.UTC(year, month - 1, date, 21));
}

/** A public page with the daily prices of the share; the day, as a query parameter, makes each move's address unique. */
export function quotePageUrl(symbol: string, day: string): string {
  return `https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}/history?d=${day}`;
}

function statusHint(status: number): string | undefined {
  return status === 404 ? "no quote for this symbol" : undefined;
}

/** Decimals the prices are given with; Yahoo's hint for the share, else cents. */
function decimalsOf(priceHint: number | undefined): number {
  return priceHint !== undefined && Number.isInteger(priceHint) && priceHint >= 0 && priceHint <= 6 ? priceHint : 2;
}

/**
 * The closes of the last trading days whose session is over at `now`, oldest first, one per day. A day without
 * a usable close (a holiday, a gap in the data) is simply absent, so the previous close is the previous row.
 */
export function readCloses(timestamps: unknown[], closes: unknown[], decimals: number, now: Date): Close[] {
  const byDay = new Map<string, number>();
  timestamps.forEach((timestamp, index) => {
    const close = closes[index];
    if (typeof timestamp !== "number" || !Number.isFinite(timestamp)) return;
    if (typeof close !== "number" || !Number.isFinite(close) || close <= 0) return;
    const day = newYorkDay(new Date(timestamp * 1000));
    // Until the session is over, the last close is only the latest price.
    if (newYorkClose(day).getTime() > now.getTime()) return;
    byDay.set(day, Number(close.toFixed(decimals)));
  });
  return [...byDay.entries()]
    .map(([day, close]) => ({ day, close }))
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))
    .slice(-(STOCK_MOVE_DAYS + 1));
}

/** One entry per day whose close moved by `threshold` percent or more from the previous close, newest first. */
export function movesOf(source: StockMoveSourceConfig, closes: Close[], decimals: number): RawEntry[] {
  const entries: RawEntry[] = [];
  for (let index = 1; index < closes.length; index += 1) {
    const previous = closes[index - 1].close;
    const { day, close } = closes[index];
    const change = (close / previous - 1) * 100;
    if (Math.abs(change) + EPSILON < source.threshold) continue;
    const sign = change >= 0 ? "+" : MINUS;
    entries.push({
      url: quotePageUrl(source.symbol, day),
      title: `${source.symbol} ${sign}${Math.abs(change).toFixed(1)} % on ${day}`,
      excerpt: `Close ${close.toFixed(decimals)} (previous ${previous.toFixed(decimals)})`,
      publishedAt: newYorkClose(day),
      format: "market",
    });
  }
  return entries.reverse();
}

/**
 * Reads the daily closes of a US share from Yahoo Finance's chart service and turns each large daily move of
 * the last trading days into an entry. There is no live price: only sessions that are over are read.
 */
export const stockMoveConnector: Connector = async (source, deps) => {
  if (source.type !== "stock-move") throw new ConnectorError(source.id, `not a stock-move source: ${source.type}`);
  // Not conditional: the same answer gives one more close once the session is over.
  const { body } = await download(source.id, stockChartUrl(source.symbol), deps, {
    headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
    statusHint,
  });

  let parsed: z.output<typeof chartSchema>;
  try {
    parsed = chartSchema.parse(JSON.parse(body));
  } catch {
    throw new ConnectorError(source.id, "not a quote series");
  }

  const result = parsed.chart.result?.[0];
  if (!result) throw new ConnectorError(source.id, "no quote for this symbol");
  const zone = result.meta?.exchangeTimezoneName;
  // The trading days and the close at 16:00 are those of New York.
  if (zone !== undefined && zone !== NEW_YORK) {
    throw new ConnectorError(source.id, `not a US listing (exchange time zone ${zone})`);
  }

  const decimals = decimalsOf(result.meta?.priceHint);
  const closes = readCloses(result.timestamp ?? [], result.indicators?.quote[0]?.close ?? [], decimals, deps.now());
  return { entries: movesOf(source, closes, decimals), dropped: 0 };
};
