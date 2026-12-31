import type { ReactNode } from "react";
import type { ItemFormat } from "@/collect/format";
import { safeHttpUrl } from "@/inbox/params";
import { FormatBadge } from "./format-badge";

export type SampleRowProps = {
  title: string;
  url: string;
  sourceName: string;
  /** The publication date, or the collection date when the feed gave none. */
  dateLabel: string;
  /** What kind of content it is, with its word in the page language, such as "Video". */
  format: { kind: ItemFormat; label: string };
  excerpt: string;
  /** Display names of the axes the item matched. */
  axes: string[];
  /** Read after the title link by screen readers, such as "(opens in a new tab)". */
  newTabLabel: string;
  /** What became of the item since the draw, such as "Rescued by Alice on 8 Dec 2026". */
  statusLabel?: string;
  /** The action, beside the item (under it on phones). */
  children?: ReactNode;
};

/**
 * One item of the weekly sample of what the filter set aside. It takes plain strings only, so it needs no
 * translation context; every value is rendered as text and only an http(s) address becomes a link. Same layout as an
 * inbox row, without the read marks: the item is not in the inbox.
 */
export function SampleRow({
  title,
  url,
  sourceName,
  dateLabel,
  format,
  excerpt,
  axes,
  newTabLabel,
  statusLabel,
  children,
}: SampleRowProps) {
  const href = safeHttpUrl(url);

  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 border-b border-line py-5 max-sm:grid-cols-1">
      <div className="min-w-0">
        <h2 className="mt-0 mb-1 max-w-measure font-sans text-[1.1875rem] leading-[1.3] font-bold tracking-normal wrap-anywhere">
          {href ? (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-inherit no-underline decoration-link decoration-2 hover:underline"
            >
              {title}
              <span className="sr-only"> {newTabLabel}</span>
            </a>
          ) : (
            title
          )}
        </h2>
        <p className="mt-0 mb-2 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-sm text-muted">
          <FormatBadge format={format.kind} label={format.label} />
          <span className="font-bold text-ink">{sourceName}</span>
          <span>{dateLabel}</span>
        </p>
        {excerpt ? (
          <p data-excerpt className="mt-0 mb-2.5 line-clamp-3 max-w-measure text-[0.9375rem] leading-normal wrap-anywhere">
            {excerpt}
          </p>
        ) : null}
        {axes.length > 0 ? (
          <ul data-axes className="m-0 flex list-none flex-wrap gap-1.5 p-0 text-[0.8125rem]">
            {axes.map((axis) => (
              <li key={axis} className="rounded bg-chip px-2 py-px">
                {axis}
              </li>
            ))}
          </ul>
        ) : null}
        {statusLabel ? (
          <p data-sample-status className="mt-2.5 mb-0 border-l-4 border-ok pl-2.5 text-[0.9375rem] font-bold">
            {statusLabel}
          </p>
        ) : null}
      </div>
      {children ? <div className="self-start max-sm:mt-3.5">{children}</div> : null}
    </li>
  );
}
