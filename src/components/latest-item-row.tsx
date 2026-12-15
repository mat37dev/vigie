import Link from "next/link";
import { LangBadge } from "./lang-badge";
import { badge } from "./retained-row";

export type LatestItemRowProps = {
  title: string;
  /** The public page of the item. */
  href: string;
  /** The pack the item was kept in, linking to its page. */
  pack: { name: string; href: string };
  /** Such as "Kept on 9 Dec 2026"; absent when the date is unknown. */
  keptLabel?: string;
  /** Such as "Score 4 / 6". */
  scoreLabel: string;
  summary: string;
  summaryLang: string;
  /** Shown when the summary is written in another language than the page. */
  langBadge?: { code: string; label: string };
};

/**
 * One of the latest kept items on the home page: enough to want to read it, the rest is on its page. Like the
 * other public rows, it takes plain strings only and shows nothing private: no excerpt, and of the members only
 * the first name of whoever kept the item.
 */
export function LatestItemRow(props: LatestItemRowProps) {
  return (
    <li className="border-b border-line py-4">
      <h3 className="mt-0 mb-1 max-w-measure font-sans text-[1.125rem] leading-[1.3] font-bold tracking-normal wrap-anywhere">
        <Link href={props.href} className="text-inherit no-underline decoration-link decoration-2 hover:underline">
          {props.title}
        </Link>
      </h3>
      <p className="mt-0 mb-1.5 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-sm text-muted">
        <Link data-pack href={props.pack.href} className="font-bold">
          {props.pack.name}
        </Link>
        {props.keptLabel ? <span>{props.keptLabel}</span> : null}
        <span data-score className={`${badge} border-line-strong text-[0.8125rem] font-bold text-ink tabular-nums`}>
          {props.scoreLabel}
        </span>
      </p>
      <div className="flex max-w-measure items-start gap-2">
        {props.langBadge ? <LangBadge code={props.langBadge.code} label={props.langBadge.label} /> : null}
        {/* Two lines at most: the whole summary is on the item's page. */}
        <p data-summary lang={props.summaryLang} className="m-0 line-clamp-2 min-w-0 text-[0.9375rem] leading-normal wrap-anywhere">
          {props.summary}
        </p>
      </div>
    </li>
  );
}
