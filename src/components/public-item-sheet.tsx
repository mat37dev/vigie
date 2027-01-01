import Link from "next/link";
import type { ReactNode } from "react";
import type { ItemFormat } from "@/collect/format";
import type { Impact } from "@/db/schema";
import { FormatBadge } from "./format-badge";
import { safeHttpUrl } from "@/inbox/params";
import { LangBadge } from "./lang-badge";
import { badge, IMPACT_BADGE } from "./retained-row";
import { button, sectionLabel } from "./ui";

type LinkTo = { name: string; href: string };

export type PublicItemSheetProps = {
  title: string;
  /** The original article, as stored; it becomes a link only when it is an http(s) address. */
  url: string;
  sourceName: string;
  /** What kind of content it is, with its word in the page language, such as "Video". */
  format?: { kind: ItemFormat; label: string };
  /** Such as "Published on 8 Dec 2026". */
  publishedLabel: string;
  /** Such as "Kept on 9 Dec 2026"; absent when the date is unknown. */
  keptLabel?: string;
  pack: LinkTo;
  axis: LinkTo;
  summary: string;
  summaryLang: string;
  langBadge?: { code: string; label: string };
  /** Such as "Score 4 / 6". */
  scoreLabel: string;
  criteria: Array<{ label: string; met: boolean }>;
  impact: Impact;
  /** The impact level in words, such as "High". */
  impactLabel: string;
  impactNote: string;
  tags: LinkTo[];
  /** The cross-check links as stored; only the http(s) ones are rendered. */
  links: string[];
  /** The share button, beside the link to the original. */
  share?: ReactNode;
  labels: {
    back: string;
    readOriginal: string;
    newTab: string;
    pack: string;
    axis: string;
    summary: string;
    reliability: string;
    met: string;
    notMet: string;
    impact: string;
    tags: string;
    links: string;
  };
};

/**
 * The public page of a retained item: what its sheet says, and nothing private (no excerpt; of the members, only
 * the first name of whoever kept the item). Besides the share button, it takes plain strings only and renders every
 * value as text; only http(s) addresses become links.
 */
export function PublicItemSheet(props: PublicItemSheetProps) {
  const { labels } = props;
  const original = safeHttpUrl(props.url);
  const links = props.links.filter((link) => safeHttpUrl(link) !== null);

  return (
    <article className="max-w-measure">
      <p className="mt-0 mb-2">
        <Link href={props.pack.href} className="text-[0.9375rem]">
          <span aria-hidden="true">← </span>
          {labels.back}
        </Link>
      </p>
      <h1 className="mt-0 mb-3 text-[2.5rem] leading-[1.1] wrap-anywhere max-sm:text-[2rem]">{props.title}</h1>
      <p className="mt-0 mb-4 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-sm text-muted">
        {props.format ? <FormatBadge format={props.format.kind} label={props.format.label} /> : null}
        <span className="font-bold text-ink">{props.sourceName}</span>
        <span>{props.publishedLabel}</span>
        {props.keptLabel ? <span data-kept>{props.keptLabel}</span> : null}
      </p>
      {original || props.share ? (
        <div className="mb-6 flex flex-wrap items-center gap-x-5 gap-y-2">
          {original ? (
            <a href={original} target="_blank" rel="noopener noreferrer" className={button}>
              {labels.readOriginal}
              <span aria-hidden="true">&nbsp;↗</span>
              <span className="sr-only"> {labels.newTab}</span>
            </a>
          ) : null}
          {props.share}
        </div>
      ) : null}

      <dl className="mt-0 mb-8 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[0.9375rem]">
        <dt className="font-bold">{labels.pack}</dt>
        <dd className="m-0">
          <Link data-pack href={props.pack.href}>
            {props.pack.name}
          </Link>
        </dd>
        <dt className="font-bold">{labels.axis}</dt>
        <dd className="m-0">
          <Link data-axis href={props.axis.href}>
            {props.axis.name}
          </Link>
        </dd>
      </dl>

      <section aria-labelledby="item-summary" className="mb-8">
        <h2 id="item-summary" className={sectionLabel}>
          {labels.summary}
        </h2>
        <div className="flex items-start gap-2.5">
          {props.langBadge ? <LangBadge code={props.langBadge.code} label={props.langBadge.label} /> : null}
          <p
            data-summary
            lang={props.summaryLang}
            className="m-0 min-w-0 text-[1.1875rem] leading-normal whitespace-pre-line wrap-anywhere"
          >
            {props.summary}
          </p>
        </div>
      </section>

      <section aria-labelledby="item-reliability" className="mb-8">
        <h2 id="item-reliability" className={`${sectionLabel} flex flex-wrap items-center gap-x-3`}>
          {labels.reliability}
          <span data-score className={`${badge} border-line-strong font-sans text-[0.8125rem] font-bold tracking-normal text-ink tabular-nums`}>
            {props.scoreLabel}
          </span>
        </h2>
        <ul className="m-0 list-none divide-y divide-line border-y border-line p-0">
          {props.criteria.map((criterion) => (
            <li key={criterion.label} data-met={criterion.met} className="flex items-center gap-3 py-2.5">
              <span
                aria-hidden="true"
                className={`inline-flex size-6 shrink-0 items-center justify-center rounded-full border-2 border-ink text-[0.8125rem] font-bold ${criterion.met ? "bg-ink text-paper" : "text-muted"}`}
              >
                {criterion.met ? "✓" : "–"}
              </span>
              <span className="flex-1">{criterion.label}</span>
              <span className={`text-sm ${criterion.met ? "font-bold" : "text-muted"}`}>
                {criterion.met ? labels.met : labels.notMet}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="item-impact" className="mb-8">
        <h2 id="item-impact" className={sectionLabel}>
          {labels.impact}
        </h2>
        <p className="m-0 flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span data-impact={props.impact} className={`${badge} text-[0.8125rem] ${IMPACT_BADGE[props.impact]}`}>
            {props.impactLabel}
          </span>
          <span lang={props.summaryLang} className="wrap-anywhere">
            {props.impactNote}
          </span>
        </p>
      </section>

      {props.tags.length > 0 ? (
        <section aria-labelledby="item-tags" className="mb-8">
          <h2 id="item-tags" className={sectionLabel}>
            {labels.tags}
          </h2>
          <ul data-tags className="m-0 flex list-none flex-wrap gap-2 p-0">
            {props.tags.map((tag) => (
              <li key={tag.name}>
                <Link
                  href={tag.href}
                  className="inline-flex min-h-8 items-center rounded-full border border-line-strong px-3 text-sm text-ink no-underline hover:bg-hover"
                >
                  #{tag.name}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {links.length > 0 ? (
        <section aria-labelledby="item-links" className="mb-8">
          <h2 id="item-links" className={sectionLabel}>
            {labels.links}
          </h2>
          <ul data-links className="m-0 flex list-none flex-col gap-1.5 p-0">
            {links.map((link) => (
              <li key={link} className="wrap-anywhere">
                <a href={link} rel="nofollow noopener noreferrer">
                  {link}
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </article>
  );
}
