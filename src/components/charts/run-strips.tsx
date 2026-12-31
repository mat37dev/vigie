import type { RecentRun } from "@/sources/collection-runs";
import { ChartValues } from "./bar-chart";

export type RunColumn = Pick<RecentRun, "id" | "finished" | "ok" | "failed" | "added" | "afterBreak"> & {
  /** The day of the run, short: it is written under one run in five. */
  date: string;
  /** The run in full, in its tooltip and to screen readers. */
  text: string;
};

export type RunStripsProps = {
  /** From the oldest to the newest, 30 at most. */
  runs: RunColumn[];
  labels: Record<Strip, string>;
  /** What the chart shows. */
  title: string;
};

type Strip = "failed" | "ok" | "added";

/** Heights in pixels: the name of a strip, the number over a bar, the space between two strips, the dates. */
const NAME = 18;
const COUNT = 16;
const GAP = 12;
const DATES = 20;

/** The least height of a bar that is not zero: one failure stays visible next to a run where every source failed. */
const LEAST = 4;

const STRIPS: Array<{ key: Strip; plot: number; /** The scale goes at least to this value. */ reach: number; fill: string }> = [
  // One failure alone is then a small bar, not one as high as a general outage.
  { key: "failed", plot: 30, reach: 5, fill: "var(--color-error)" },
  { key: "ok", plot: 20, reach: 1, fill: "var(--color-link)" },
  { key: "added", plot: 40, reach: 1, fill: "var(--color-link)" },
];

const HEIGHT = STRIPS.reduce((total, { plot }) => total + NAME + COUNT + plot + GAP, 0) + DATES;

/** A phone shows two rows of this many runs, one under the other (`grid-cols-15` below). */
const RUNS_PER_PHONE_ROW = 15;
const DATE_EVERY = 5;

/**
 * The last runs of the collection, one column each, in three strips one under the other: failed sources, sources
 * read, new items. Each strip has its own scale. In one bar per run, one failure among sixty sources would be a
 * sixtieth of its height; here it is a bar of its own, in the only strip with the colour of errors, which is empty
 * when all goes well. Each column is a drawing with widths in percentages and heights in pixels, so the text keeps
 * its size and the columns wrap on a phone.
 */
export function RunStrips({ runs, labels, title }: RunStripsProps) {
  const strips = STRIPS.map((strip, index) => {
    const top = STRIPS.slice(0, index).reduce((total, { plot }) => total + NAME + COUNT + plot + GAP, 0);
    const max = Math.max(strip.reach, ...runs.map((run) => run[strip.key]));
    return { ...strip, top, base: top + NAME + COUNT + strip.plot, max };
  });

  return (
    <>
      <div role="img" aria-label={title}>
        <div aria-hidden="true" className="grid grid-cols-15 gap-y-5 md:grid-cols-30">
          {runs.map((run, index) => (
            <svg key={run.id} width="100%" height={HEIGHT} className="block overflow-visible">
              <title>{run.text}</title>
              <rect data-hit width="100%" height="100%" fill="none" pointerEvents="all" />
              {strips.map(({ key, plot, fill, top, base, max }) => {
                const value = run[key];
                const height = value > 0 ? Number(Math.max(LEAST, (value / max) * plot).toFixed(1)) : 0;
                // The zeros of the failures are left out, so that the strip is empty when nothing failed.
                const count = !run.finished ? "–" : value > 0 || key !== "failed" ? value : null;
                return (
                  <g key={key}>
                    {index % RUNS_PER_PHONE_ROW === 0 ? (
                      <text x={0} y={top + 12} fontSize={13} fill="var(--color-ink)" className={index > 0 ? "md:hidden" : undefined}>
                        {labels[key]}
                      </text>
                    ) : null}
                    <line x1="0%" x2="100%" y1={base} y2={base} stroke="var(--color-line-strong)" strokeWidth={1} />
                    {run.finished && value > 0 ? (
                      <rect data-strip={key} data-value={value} x="15%" y={base - height} width="70%" height={height} rx={2} fill={fill} />
                    ) : null}
                    {count === null ? null : (
                      <text data-count={key} x="50%" y={base - (run.finished ? height : 0) - 4} textAnchor="middle" fontSize={11} fill="var(--color-ink)">
                        {count}
                      </text>
                    )}
                  </g>
                );
              })}
              {run.afterBreak ? (
                <g data-break>
                  {strips.map(({ key, top, base }) => (
                    <line key={key} x1={0} x2={0} y1={top + NAME} y2={base} stroke="var(--color-ink)" strokeWidth={1.5} strokeDasharray="4 3" />
                  ))}
                </g>
              ) : null}
              {index % DATE_EVERY === 0 ? (
                <text x={0} y={HEIGHT - GAP - 3} fontSize={12} fill="var(--color-muted)">
                  {run.date}
                </text>
              ) : null}
            </svg>
          ))}
        </div>
      </div>
      <ChartValues items={runs.map((run) => run.text)} />
    </>
  );
}
