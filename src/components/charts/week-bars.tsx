import type { RisingWeek } from "@/stats/rising";

/** In pixels: the drawing is never scaled, so its numbers stay readable whatever the column. */
const SLOT = 20;
const BAR = 14;
const TOP = 14;
const PLOT = 24;
const BASE = TOP + PLOT;

/** The least height of a bar that is not zero: one title stays visible beside a week of hundreds. */
const LEAST = 2;

/**
 * A small bar per week, from the oldest to this one, with its value above. The scale is the one of the term: the
 * values compare the terms. A week without data is a short dash, apart from the line the others stand on, and has no value, unlike a 0.
 * `label` says the weeks in one sentence, since an image hides what it holds from screen readers.
 */
export function WeekBars({ weeks, label, weekText }: { weeks: RisingWeek[]; label: string; weekText: (week: RisingWeek) => string }) {
  const max = Math.max(1, ...weeks.map((week) => week.count ?? 0));

  return (
    <svg role="img" aria-label={label} data-weeks width={weeks.length * SLOT} height={BASE + 2} className="block shrink-0">
      {weeks.map((week, index) => {
        const { count } = week;
        const x = index * SLOT;
        const height = count ? Math.max(LEAST, Math.round((count / max) * PLOT)) : 0;
        const last = index === weeks.length - 1;
        return (
          <g key={week.from} data-missing={count === null || undefined}>
            <title>{weekText(week)}</title>
            <rect data-hit x={x} y={0} width={SLOT} height={BASE + 2} fill="none" pointerEvents="all" />
            {count === null ? (
              <line x1={x + 6} x2={x + SLOT - 6} y1={BASE - 0.5} y2={BASE - 0.5} stroke="var(--color-muted)" strokeWidth={1.5} />
            ) : (
              <line x1={x} x2={x + SLOT} y1={BASE + 0.5} y2={BASE + 0.5} stroke="var(--color-line-strong)" strokeWidth={1} />
            )}
            {count ? (
              <rect data-value={count} x={x + (SLOT - BAR) / 2} y={BASE - height} width={BAR} height={height} rx={2} fill="var(--color-link)" />
            ) : null}
            {count === null ? null : (
              <text
                x={x + SLOT / 2}
                y={BASE - height - 3}
                textAnchor="middle"
                fontSize={11}
                fontWeight={last ? 700 : undefined}
                fill={last ? "var(--color-ink)" : "var(--color-muted)"}
              >
                {count}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
