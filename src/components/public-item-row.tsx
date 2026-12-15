import Link from "next/link";
import type { ItemFormat } from "@/collect/format";
import type { Impact } from "@/db/schema";
import { FormatBadge } from "./format-badge";
import { LangBadge } from "./lang-badge";
import { badge, IMPACT_BADGE } from "./retained-row";

export type PublicItemRowProps = {
  title: string;
  /**
   * Where the title leads. With `newTabLabel` it is the original article, opened in a new tab; null leaves the
   * title as plain text, for an address that is not http(s).
   */
  link: { href: string; newTabLabel?: string } | null;
  sourceName: string;
  /** The publication date, or the collection date when the feed gave none. */
  dateLabel: string;
  /** Such as "Kept on 11 Dec 2026 by Mathieu"; left out where the page already says it. */
  keptLabel?: string;
  /** What kind of content it is, with its word in the page language, such as "Video". */
  format?: { kind: ItemFormat; label: string };
  summary: string;
  /** The language the summary is written in, set on it for screen readers and translators. */
  summaryLang: string;
  /** Shown when the summary is written in another language than the page. */
  langBadge?: { code: string; label: string };
  /** Such as "Score 4 / 6". */
  scoreLabel: string;
  impact: Impact;
  /** Such as "Impact: High". */
  impactLabel: string;
  /** The axis, linking to the pack page filtered by it. */
  axis: { name: string; href: string };
  /** The tags, each linking to the pack page filtered by it. */
  tags: Array<{ name: string; href: string }>;
  /** Accessible name of the tag list. */
  tagsLabel: string;
};

/**
 * One retained item on a public page, with what its sheet says and nothing private: no excerpt, and of the
 * members only the first name of whoever kept the item.
 * It takes plain strings only, so it needs no translation context.
 */
export function PublicItemRow({
  title,
  link,
  sourceName,
  dateLabel,
  keptLabel,
  format,
  summary,
  summaryLang,
  langBadge,
  scoreLabel,
  impact,
  impactLabel,
  axis,
  tags,
  tagsLabel,
}: PublicItemRowProps) {
  const titleClass = "text-inherit no-underline decoration-link decoration-2 hover:underline";

  return (
    <li className="border-b border-line py-5">
      <h2 className="mt-0 mb-1 max-w-measure font-sans text-[1.1875rem] leading-[1.3] font-bold tracking-normal wrap-anywhere">
        {link === null ? (
          title
        ) : link.newTabLabel ? (
          <a href={link.href} target="_blank" rel="noopener noreferrer" className={titleClass}>
            {title}
            <span className="sr-only"> {link.newTabLabel}</span>
          </a>
        ) : (
          <Link href={link.href} className={titleClass}>
            {title}
          </Link>
        )}
      </h2>
      <p className="mt-0 mb-2 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-sm text-muted">
        {format ? <FormatBadge format={format.kind} label={format.label} /> : null}
        <span className="font-bold text-ink">{sourceName}</span>
        <span>{dateLabel}</span>
        {keptLabel ? <span data-kept>{keptLabel}</span> : null}
      </p>
      <p data-badges className="mt-0 mb-2 flex flex-wrap gap-1.5 text-[0.8125rem]">
        <span data-score className={`${badge} border-line-strong font-bold tabular-nums`}>
          {scoreLabel}
        </span>
        <span data-impact={impact} className={`${badge} ${IMPACT_BADGE[impact]}`}>
          {impactLabel}
        </span>
        <Link data-axis href={axis.href} className="rounded bg-chip px-2 py-px text-ink no-underline hover:underline">
          {axis.name}
        </Link>
      </p>
      <div className="mb-2 flex max-w-measure items-start gap-2">
        {langBadge ? <LangBadge code={langBadge.code} label={langBadge.label} /> : null}
        <p
          data-summary
          lang={summaryLang}
          className="m-0 min-w-0 text-[0.9375rem] leading-normal whitespace-pre-line wrap-anywhere"
        >
          {summary}
        </p>
      </div>
      {tags.length > 0 ? (
        <ul data-tags aria-label={tagsLabel} className="m-0 flex list-none flex-wrap gap-x-2.5 gap-y-1 p-0 text-[0.8125rem]">
          {tags.map((tag) => (
            <li key={tag.name}>
              <Link href={tag.href} className="inline-flex min-h-6 items-center text-muted no-underline hover:text-ink hover:underline">
                #{tag.name}
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}
