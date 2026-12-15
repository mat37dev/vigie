import Link from "next/link";
import type { SheetLang } from "@/db/schema";
import { publicItemPath, publicSelectionPath } from "@/public/params";
import { LangBadge } from "./lang-badge";
import { sectionLabel } from "./ui";

export type PublicCitedItemsProps = {
  locale: string;
  packId: string;
  items: Array<{ id: number; title: string; axis: string; summary: string; summaryLang: SheetLang }>;
  /** Such as "Cited items". */
  heading: string;
  /** Such as "3 items". */
  countLabel: string;
  axisName: (axis: string) => string;
  /** Such as "Summary in English", for a summary in another language than the page. */
  summaryLangLabel: (lang: SheetLang) => string;
};

/**
 * The items a published digest or article cites, under its text: each links to its public page, with its axis
 * and its summary, never its excerpt. Every value is rendered as text.
 */
export function PublicCitedItems({ locale, packId, items, heading, countLabel, axisName, summaryLangLabel }: PublicCitedItemsProps) {
  if (items.length === 0) {
    return null;
  }
  return (
    <section lang={locale} aria-labelledby="cited-items" className="mt-10 border-t border-line pt-6">
      <h2 id="cited-items" className={sectionLabel}>
        {heading} <span className="font-sans text-sm text-muted tabular-nums">({countLabel})</span>
      </h2>
      <ol className="m-0 list-none border-t border-line p-0">
        {items.map((item) => (
          <li key={item.id} data-cited={item.id} className="border-b border-line py-3">
            <h3 className="m-0 font-sans text-base leading-[1.35] font-bold tracking-normal wrap-anywhere">
              <Link href={publicItemPath(locale, item.id)} className="text-inherit no-underline decoration-link decoration-2 hover:underline">
                {item.title}
              </Link>
            </h3>
            <p className="mt-1 mb-1 text-[0.8125rem]">
              <Link
                href={publicSelectionPath(locale, packId, { axis: item.axis })}
                className="rounded bg-chip px-2 py-px text-ink no-underline hover:underline"
              >
                {axisName(item.axis)}
              </Link>
            </p>
            <div className="flex items-start gap-2">
              {item.summaryLang === locale ? null : <LangBadge code={item.summaryLang.toUpperCase()} label={summaryLangLabel(item.summaryLang)} />}
              <p lang={item.summaryLang} className="m-0 min-w-0 text-[0.9375rem] leading-normal whitespace-pre-line wrap-anywhere">
                {item.summary}
              </p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
