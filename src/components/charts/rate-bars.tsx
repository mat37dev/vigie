import type { ReactNode } from "react";
import { ChartValues } from "./bar-chart";

export type RateBar = {
  id: string;
  label: string;
  /** Between 0 and 1. */
  rate: number;
  /** The rate as written, such as "25%". */
  value: string;
  /** What the rate stands on, such as "1 of 4". */
  count: string;
  /** The bar in full, in its tooltip and to screen readers. */
  text: string;
  /** Something to show under the label. */
  mark?: ReactNode;
};

export type RateBarsProps = {
  bars: RateBar[];
  /** The rate the line is drawn at, between 0 and 1. */
  threshold: number;
  thresholdLabel: string;
  /** What the chart shows. */
  title: string;
};

const BAR = 12;

/** A rate as a position on the track, which always goes from 0 to 100%. */
const position = (rate: number) => `${Number((rate * 100).toFixed(2))}%`;

function ThresholdLine({ x }: { x: string }) {
  return <line data-threshold x1={x} x2={x} y1="0%" y2="100%" stroke="var(--color-ink)" strokeWidth={2} strokeDasharray="4 3" />;
}

/**
 * Horizontal bars of rates, for many rows with long names. Unlike `BarChart`, the text is not part of a drawing that
 * is scaled down with the screen: names wrap, and on a phone each bar goes under its name. The threshold crosses every
 * row at the same place, so on a wide screen its pieces make one line.
 */
export function RateBars({ bars, threshold, thresholdLabel, title }: RateBarsProps) {
  return (
    <>
      <div role="img" aria-label={title}>
        <div aria-hidden="true" className="text-[0.9375rem] leading-snug">
          <div className="mb-2 flex items-center gap-2 text-sm text-muted">
            <svg width={2} height={18} className="shrink-0 overflow-visible">
              <line x1={1} x2={1} y1={0} y2={18} stroke="var(--color-ink)" strokeWidth={2} strokeDasharray="4 3" />
            </svg>
            <span>{thresholdLabel}</span>
          </div>
          {bars.map((bar) => (
            <div
              key={bar.id}
              title={bar.text}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 pb-2.5 sm:grid-cols-[15rem_minmax(0,1fr)_7.5rem] sm:pb-0"
            >
              <div className="wrap-anywhere sm:py-1.5">
                <span>{bar.label}</span>
                {bar.mark}
              </div>
              <div className="text-right whitespace-nowrap tabular-nums sm:order-last">
                <span className="font-bold">{bar.value}</span> <span className="text-sm text-muted">{bar.count}</span>
              </div>
              {/* The drawing is out of the flow: it takes the height of the row instead of giving it its own. */}
              <div className="relative col-span-2 h-5 sm:col-span-1 sm:h-full sm:min-h-7">
                <svg width="100%" height="100%" className="absolute inset-0">
                  <line x1={0.5} x2={0.5} y1="0%" y2="100%" stroke="var(--color-line-strong)" strokeWidth={1} />
                  <rect data-rate={bar.rate} x={0} y="50%" width={position(bar.rate)} height={BAR} rx={2} transform={`translate(0 ${-BAR / 2})`} fill="var(--color-link)" />
                  <ThresholdLine x={position(threshold)} />
                </svg>
              </div>
            </div>
          ))}
        </div>
      </div>
      <ChartValues items={bars.map((bar) => bar.text)} />
    </>
  );
}
