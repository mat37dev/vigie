import Link from "next/link";
import type { Impact } from "@/db/schema";

export type ImpactRow = {
  label: string;
  /** Where the row leads: a path, and the name of the link, which says the values too. */
  link?: { href: string; label: string };
} & Record<Impact, number>;

export type ImpactSplitProps = {
  rows: ImpactRow[];
  /** What the chart shows, such as "Impact of the items kept over the last 30 days, per axis". */
  title: string;
  labels: Record<Impact, string>;
  /** Such as "3 items"; "no item" for 0. */
  countLabel: (count: number) => string;
  /** The tooltip of a part: "High: 3 items" by default. */
  partText?: (label: string, count: number) => string;
};

/** The order of the parts, in a bar and in the line under it. */
const LEVELS = ["high", "medium", "low"] as const satisfies readonly Impact[];

/**
 * From full to hollow, so the order of the levels shows without telling hues apart. The ink, the medium colour and the
 * page are each 3:1 from the next. The border is what is left where the system replaces the colours.
 */
const FILL: Record<Impact, string> = {
  high: "border-ink bg-ink",
  medium: "border-impact-medium bg-impact-medium",
  low: "border-impact-medium",
};

const total = (row: ImpactRow) => row.high + row.medium + row.low;

/**
 * How many kept items of each axis have a high, medium and low impact: a stacked bar per axis, all on the same scale,
 * with the total and each level written. It is made of text and boxes rather than drawn as SVG: names, counts and
 * levels wrap on a phone instead of shrinking, and screen readers read them as they are. A part has a least width, so
 * that one item among hundreds still shows.
 */
export function ImpactSplit({ rows, title, labels, countLabel, partText = (label, count) => `${label}: ${countLabel(count)}` }: ImpactSplitProps) {
  const max = Math.max(1, ...rows.map(total));

  return (
    <ul aria-label={title} className="m-0 flex list-none flex-col gap-4 p-0 text-sm">
      {rows.map((row) => {
        const count = total(row);
        const head = (
          <span className="flex items-baseline justify-between gap-3">
            <span className={row.link && count > 0 ? "text-link underline underline-offset-[0.15em] group-hover:no-underline" : undefined}>
              {row.label}
            </span>
            <span className={`shrink-0 tabular-nums ${count > 0 ? "" : "text-muted"}`}>{countLabel(count)}</span>
          </span>
        );
        if (count === 0) {
          return <li key={row.label}>{head}</li>;
        }
        const drawing = (
          <>
            {head}
            <span data-bar className="mt-1 flex h-3.5 min-w-min gap-0.5" style={{ width: `${(count / max) * 100}%` }}>
              {LEVELS.filter((level) => row[level] > 0).map((level) => (
                <span
                  key={level}
                  data-part={level}
                  data-value={row[level]}
                  title={partText(labels[level], row[level])}
                  className={`min-w-1.5 basis-0 border-[1.5px] ${FILL[level]}`}
                  style={{ flexGrow: row[level] }}
                />
              ))}
            </span>
            <span className="mt-1 flex flex-wrap gap-x-3.5 text-[0.8125rem] text-muted tabular-nums">
              {LEVELS.map((level) => (
                <span key={level} className="inline-flex items-center gap-1.5">
                  <span aria-hidden="true" className={`size-2.5 border-[1.5px] ${FILL[level]}`} />
                  {`${labels[level]} ${row[level]}`}
                </span>
              ))}
            </span>
          </>
        );
        return (
          <li key={row.label}>
            {row.link ? (
              <Link href={row.link.href} aria-label={row.link.label} className="group block text-ink no-underline">
                {drawing}
              </Link>
            ) : (
              drawing
            )}
          </li>
        );
      })}
    </ul>
  );
}
