import type { ReactNode } from "react";
import type { Impact } from "@/db/schema";
import type { ItemFormat } from "@/collect/format";
import { safeHttpUrl } from "@/inbox/params";
import { FormatBadge } from "./format-badge";

export type RetainedRowProps = {
  title: string;
  url: string;
  sourceName: string;
  /** The publication date, or the collection date when the feed gave none. */
  dateLabel: string;
  /** What kind of content it is, with its word in the page language, such as "Video". */
  format?: { kind: ItemFormat; label: string };
  summary: string;
  /** Such as "Score 4 / 6". */
  scoreLabel: string;
  impact: Impact;
  /** Such as "Impact: High". The level is said in words, the border only repeats it. */
  impactLabel: string;
  axisLabel: string;
  tags: string[];
  /** Accessible name of the tag list. */
  tagsLabel: string;
  /** Who kept the item and when, such as "Kept by Alice on 8 Dec 2026". */
  keptLabel?: string;
  /** Set while the sheet has an open review request, such as "Review requested by Bruno". */
  reviewLabel?: string;
  /** Read after the title link by screen readers, such as "(opens in a new tab)". */
  newTabLabel: string;
  /** The actions, beside the item (under it on phones). */
  children?: ReactNode;
};

/** A stronger border as the impact grows, on top of the word that says it. */
export const IMPACT_BADGE: Record<Impact, string> = {
  low: "border-line font-normal",
  medium: "border-line-strong font-normal",
  high: "border-ink font-bold",
};

/** The shape of the score and impact badges. */
export const badge = "rounded border px-2 py-px";

/**
 * One retained item, with what its sheet says. It takes plain strings only, so it needs no translation
 * context; every value is rendered as text and only an http(s) address becomes a link. Same layout as an
 * inbox row: content on the left, actions on the right.
 */
export function RetainedRow({
  title,
  url,
  sourceName,
  dateLabel,
  format,
  summary,
  scoreLabel,
  impact,
  impactLabel,
  axisLabel,
  tags,
  tagsLabel,
  keptLabel,
  reviewLabel,
  newTabLabel,
  children,
}: RetainedRowProps) {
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
          {format ? <FormatBadge format={format.kind} label={format.label} /> : null}
          <span className="font-bold text-ink">{sourceName}</span>
          <span>{dateLabel}</span>
        </p>
        <p data-badges className="mt-0 mb-2 flex flex-wrap gap-1.5 text-[0.8125rem]">
          <span data-score className={`${badge} border-line-strong font-bold tabular-nums`}>
            {scoreLabel}
          </span>
          <span data-impact={impact} className={`${badge} ${IMPACT_BADGE[impact]}`}>
            {impactLabel}
          </span>
          <span data-axis className="rounded bg-chip px-2 py-px">
            {axisLabel}
          </span>
          {reviewLabel ? (
            <span data-review className="rounded-full border border-dashed border-ink px-2 py-px">
              {reviewLabel}
            </span>
          ) : null}
        </p>
        <p data-summary className="mt-0 mb-2 line-clamp-3 max-w-measure text-[0.9375rem] leading-normal whitespace-pre-line wrap-anywhere">
          {summary}
        </p>
        {tags.length > 0 ? (
          <ul data-tags aria-label={tagsLabel} className="mt-0 mb-2 flex list-none flex-wrap gap-1.5 p-0 text-[0.8125rem] text-muted">
            {tags.map((tag) => (
              <li key={tag}>#{tag}</li>
            ))}
          </ul>
        ) : null}
        {keptLabel ? (
          <p data-kept className="m-0 text-sm text-muted">
            {keptLabel}
          </p>
        ) : null}
      </div>
      {children ? <div className="self-start max-sm:mt-3.5">{children}</div> : null}
    </li>
  );
}
