import Link from "next/link";
import { LangBadge } from "./lang-badge";
import { sectionLabel } from "./ui";

export type PublicCitation = {
  /** Unique within the list, such as `article-salesforce-agentforce`. */
  key: string;
  href: string;
  title: string;
  /** The language the text is written in. */
  lang: string;
  /** Such as "Article" or "Digest". */
  kindLabel: string;
  /** Such as "9 Dec 2026". */
  dateLabel: string;
  /** Present when the text is in another language than the page. */
  langBadge?: { code: string; label: string };
};

/** The published articles and digests that cite an item, under its public page. Nothing shows when none does. */
export function PublicCitations({ heading, citations }: { heading: string; citations: PublicCitation[] }) {
  if (citations.length === 0) {
    return null;
  }
  return (
    <section aria-labelledby="item-cited-in" data-cited-in className="mt-2 max-w-measure border-t border-line pt-6">
      <h2 id="item-cited-in" className={sectionLabel}>
        {heading}
      </h2>
      <ul className="m-0 list-none border-t border-line p-0">
        {citations.map((citation) => (
          <li key={citation.key} className="border-b border-line py-3">
            <p className="m-0 flex items-start gap-2 font-bold wrap-anywhere">
              <Link href={citation.href} lang={citation.lang} className="min-w-0 text-inherit no-underline decoration-link decoration-2 hover:underline">
                {citation.title}
              </Link>
              {citation.langBadge ? <LangBadge code={citation.langBadge.code} label={citation.langBadge.label} /> : null}
            </p>
            <p className="mt-0.5 mb-0 flex flex-wrap gap-x-3 text-sm text-muted">
              <span>{citation.kindLabel}</span>
              <span>{citation.dateLabel}</span>
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
