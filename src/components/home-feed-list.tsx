import Link from "next/link";
import type { ItemFormat } from "@/collect/format";
import { FormatBadge } from "./format-badge";

/** One item of a pack's official feed on its home card, in plain strings. */
export type HomeFeedRow = {
  id: number;
  title: string;
  /** The original, opened in a new tab. */
  href: string;
  sourceName: string;
  dateLabel: string;
  format: { kind: ItemFormat; label: string };
  /** Set when the team kept the item: the mark of the selection and the item's public page. */
  kept?: { label: string; href: string };
};

/**
 * The first items of a pack's official feed, on its home card: one line each, with the format, the source and
 * the date. An item the team kept carries the mark of the selection, so it never passes for unsorted.
 */
export function HomeFeedList({ rows, newTabLabel }: { rows: HomeFeedRow[]; newTabLabel: string }) {
  return (
    <ul data-home-feed className="m-0 list-none p-0">
      {rows.map((row) => (
        <li key={row.id} className="flex items-baseline gap-2.5 border-b border-line py-2 text-[0.9375rem]">
          <FormatBadge format={row.format.kind} label={row.format.label} />
          <span className="min-w-0 wrap-anywhere">
            <a href={row.href} target="_blank" rel="noopener noreferrer" className="text-ink">
              {row.title}
              <span className="sr-only"> {newTabLabel}</span>
            </a>
            <span className="text-sm text-muted">
              {" "}
              · {row.sourceName} · {row.dateLabel}
            </span>
            {row.kept ? (
              <>
                {" "}
                <Link
                  data-kept
                  href={row.kept.href}
                  className="rounded bg-signal px-2 py-px text-[0.8125rem] font-bold text-on-signal no-underline hover:underline"
                >
                  {row.kept.label}
                </Link>
              </>
            ) : null}
          </span>
        </li>
      ))}
    </ul>
  );
}
