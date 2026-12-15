import Link from "next/link";
import type { ItemFormat } from "@/collect/format";
import { FormatBadge } from "./format-badge";

/** One item of the official feed, in plain strings, ready to show. */
export type ShowcaseRow = {
  id: number;
  title: string;
  /** The original, opened in a new tab. */
  href: string;
  sourceName: string;
  dateLabel: string;
  format: { kind: ItemFormat; label: string };
  /** The names of the axes the item touches. */
  axes: string[];
  /** The video thumbnail, when the link is a YouTube video. */
  thumbnail?: string | null;
  /** Set when the team kept the item: the mark and the item's public page. */
  kept?: { label: string; href: string };
};

export type ShowcaseListProps = {
  rows: ShowcaseRow[];
  title: string;
  /** Such as "Unsorted", shown next to the title. */
  unsortedLabel: string;
  /** What the feed is, in one sentence. */
  intro: string;
  newTabLabel: string;
  emptyText: string;
};

/**
 * The official feed of a pack: what its official sources publish, marked as unsorted so it never passes for the
 * team's selection. It shows the title, the source, the date, the format and the axes; never the feed excerpt.
 */
export function ShowcaseList({ rows, title, unsortedLabel, intro, newTabLabel, emptyText }: ShowcaseListProps) {
  return (
    <section data-showcase aria-labelledby="showcase-title">
      <h2 id="showcase-title" className="m-0 flex flex-wrap items-center gap-3 text-[1.75rem]">
        {title}
        <span className="rounded border border-dashed border-line-strong px-2 py-px font-sans text-[0.8125rem] font-bold tracking-normal text-muted">
          {unsortedLabel}
        </span>
      </h2>
      <p className="mt-1 mb-4 max-w-measure text-[0.9375rem] text-muted">{intro}</p>
      {rows.length === 0 ? (
        <p className="m-0 text-muted">{emptyText}</p>
      ) : (
        <ul className="m-0 list-none p-0">
          {rows.map((row) => (
            <li key={row.id} data-showcase-item className="flex gap-4 border-b border-line py-3">
              {row.thumbnail ? (
                // A third-party thumbnail at its own size: the image optimizer of Next.js would only proxy it.
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={row.thumbnail}
                  alt=""
                  loading="lazy"
                  width={160}
                  height={90}
                  className="h-[90px] w-40 shrink-0 rounded object-cover max-sm:h-[63px] max-sm:w-28"
                />
              ) : null}
              <div className="min-w-0">
                <h3 className="mt-0 mb-1 font-sans text-[1.0625rem] leading-[1.3] font-bold tracking-normal wrap-anywhere">
                  <a
                    href={row.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-ink underline-offset-[0.15em] hover:underline"
                  >
                    {row.title}
                    <span className="sr-only"> {newTabLabel}</span>
                  </a>
                </h3>
                <p className="m-0 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
                  <FormatBadge format={row.format.kind} label={row.format.label} />
                  <span className="font-bold text-ink">{row.sourceName}</span>
                  <span>{row.dateLabel}</span>
                  {row.axes.map((axis) => (
                    <span key={axis} className="rounded bg-chip px-2 py-px text-[0.8125rem] text-ink">
                      {axis}
                    </span>
                  ))}
                  {row.kept ? (
                    <Link
                      data-kept
                      href={row.kept.href}
                      className="rounded bg-signal px-2 py-px text-[0.8125rem] font-bold text-on-signal no-underline hover:underline"
                    >
                      {row.kept.label}
                    </Link>
                  ) : null}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
