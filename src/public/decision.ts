import { publicArticlePath } from "@/articles/paths";
import type { DecisionEvidence } from "@/components/decision-chain";
import type { Evidence } from "@/decision/queries";
import { formatDate } from "@/inbox/format";
import { publicItemPath } from "./params";
import { markdownToText, shorten } from "./plain-text";

/** How much of an article introduces it: about the three lines of an item's summary. */
const ARTICLE_START_MAX_LENGTH = 240;

/** The first lines of an article in plain text. Its headings are left out: on one line they would run into the text. */
function articleStart(body: string): string {
  return shorten(markdownToText(body.replace(/^ {0,3}#{1,6}[ \t].*$/gm, "")), ARTICLE_START_MAX_LENGTH);
}

/** The words the page takes from other namespaces, already translated. */
export type EvidenceWords = {
  item: string;
  article: string;
  /** Such as "Impact: high". */
  impact: (level: "low" | "medium" | "high") => string;
  /** Such as "The highest of the 3 items it cites". */
  articleImpact: (count: number) => string;
  summaryLang: (lang: "fr" | "en") => string;
  articleLang: (lang: "fr" | "en") => string;
};

/** The evidence of a decision in the words of its page: the summary of an item, the start of an article. */
export function evidenceEntries(evidence: readonly Evidence[], locale: string, packId: string, words: EvidenceWords): DecisionEvidence[] {
  return evidence.map((entry) => {
    const date = formatDate(entry.date, locale);
    if (entry.kind === "item") {
      return {
        key: `item-${entry.id}`,
        href: publicItemPath(locale, entry.id),
        title: entry.title,
        details: [words.item, entry.sourceName, date],
        text: entry.summary,
        textLang: entry.summaryLang,
        langBadge:
          entry.summaryLang === locale
            ? undefined
            : { code: entry.summaryLang.toUpperCase(), label: words.summaryLang(entry.summaryLang) },
        impact: { level: entry.impact, label: words.impact(entry.impact), note: entry.impactNote },
      };
    }
    return {
      key: `article-${entry.slug}`,
      href: publicArticlePath(locale, packId, entry.slug),
      title: entry.title,
      titleLang: entry.lang,
      details: [words.article, date],
      text: articleStart(entry.body),
      textLang: entry.lang,
      langBadge:
        entry.lang === locale ? undefined : { code: entry.lang.toUpperCase(), label: words.articleLang(entry.lang) },
      impact:
        entry.impact === null
          ? undefined
          : { level: entry.impact, label: words.impact(entry.impact), note: words.articleImpact(entry.citedCount), noteLang: locale },
    };
  });
}
