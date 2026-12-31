import Link from "next/link";
import type { Impact } from "@/db/schema";
import type { Decision } from "@/packs/schema";
import { LangBadge } from "./lang-badge";
import { MarkdownText } from "./markdown-text";
import { badge, IMPACT_BADGE } from "./retained-row";

export type DecisionEvidence = {
  /** Unique within the list. */
  key: string;
  href: string;
  title: string;
  /** The language of an article's title and text; absent for an item, whose title is as its source wrote it. */
  titleLang?: string;
  /** Such as "Item kept", the source and the date, shown side by side. */
  details: string[];
  text: string;
  textLang: string;
  /** Present when the text is in another language than the page. */
  langBadge?: { code: string; label: string };
  /** `note` is what the impact is; it is in the language of the text unless `noteLang` says otherwise. */
  impact?: { level: Impact; label: string; note: string; noteLang?: string };
};

export type DecisionChainProps = {
  question: string;
  evidence: DecisionEvidence[];
  decision: { status: Decision["status"]; text: string };
  labels: {
    question: string;
    evidence: string;
    evidenceIntro: string;
    noEvidence: string;
    decision: string;
    /** Such as "Provisional". */
    status: string;
    /** Such as "Decided on Mar 30, 2027". */
    date: string;
    /** Says that a draft may still change; absent for a final decision. */
    draftNote?: string;
  };
};

const STATUS_BADGE: Record<Decision["status"], string> = {
  draft: "border-dashed border-line-strong bg-transparent text-ink",
  final: "border-ink bg-ink text-paper",
};

/** The status of a decision: outlined in dashes for a draft, filled for a final one. */
export function DecisionStatus({ status, label }: { status: Decision["status"]; label: string }) {
  return (
    <span
      data-decision-status={status}
      className={`inline-flex items-center rounded border-[1.5px] px-2.5 py-0.5 font-sans text-sm font-bold tracking-normal whitespace-nowrap ${STATUS_BADGE[status]}`}
    >
      {label}
    </span>
  );
}

/** One numbered step, hung on the line that joins the question to the decision. */
function Step({ number, id, title, last, children }: { number: number; id: string; title: string; last?: boolean; children: React.ReactNode }) {
  return (
    <section
      aria-labelledby={id}
      data-step={id}
      className={`relative ml-4 border-l-2 pl-9 max-sm:pl-7 ${last ? "border-transparent" : "border-line-strong pb-10"}`}
    >
      <span
        aria-hidden="true"
        className="absolute top-0 -left-[1.0625rem] inline-flex size-8 items-center justify-center rounded-full bg-ink text-[0.9375rem] font-bold text-paper"
      >
        {number}
      </span>
      <h2 id={id} className="mt-0 mb-3 pt-1 text-xl text-muted">
        {title}
      </h2>
      {children}
    </section>
  );
}

/**
 * The decision page of a pack as one chain: the question, what the watch found that weighs on it, with its
 * impact, and the decision. It takes plain strings only, so it shows nothing it is not given; the text of the
 * decision is Markdown, everything else is rendered as text.
 */
export function DecisionChain({ question, evidence, decision, labels }: DecisionChainProps) {
  const draft = decision.status === "draft";
  return (
    <div className="max-w-measure">
      <Step number={1} id="decision-question" title={labels.question}>
        <p className="m-0 font-title text-[2rem] leading-[1.15] font-bold wrap-anywhere max-sm:text-[1.625rem]">{question}</p>
      </Step>

      <Step number={2} id="decision-evidence" title={labels.evidence}>
        {evidence.length === 0 ? (
          <p className="m-0 text-muted">{labels.noEvidence}</p>
        ) : (
          <>
            <p className="mt-0 mb-3 text-[0.9375rem]">{labels.evidenceIntro}</p>
            <ol className="m-0 list-none border-t border-line p-0">
              {evidence.map((entry) => (
                <li key={entry.key} data-evidence={entry.key} className="border-b border-line py-4">
                  <h3 lang={entry.titleLang} className="m-0 font-sans text-lg leading-[1.35] font-bold tracking-normal wrap-anywhere">
                    <Link href={entry.href} className="text-inherit no-underline decoration-link decoration-2 hover:underline">
                      {entry.title}
                    </Link>
                  </h3>
                  <p className="mt-0.5 mb-2 flex flex-wrap gap-x-3 text-sm text-muted">
                    {entry.details.map((detail) => (
                      <span key={detail}>{detail}</span>
                    ))}
                  </p>
                  {entry.text ? (
                    <div className="flex items-start gap-2">
                      {entry.langBadge ? <LangBadge code={entry.langBadge.code} label={entry.langBadge.label} /> : null}
                      <p lang={entry.textLang} className="m-0 min-w-0 text-[0.9375rem] leading-normal whitespace-pre-line wrap-anywhere">
                        {entry.text}
                      </p>
                    </div>
                  ) : null}
                  {entry.impact ? (
                    <p className="mt-2.5 mb-0 flex flex-wrap items-baseline gap-x-2.5 gap-y-1 text-[0.9375rem]">
                      <span data-impact={entry.impact.level} className={`${badge} text-[0.8125rem] ${IMPACT_BADGE[entry.impact.level]}`}>
                        {entry.impact.label}
                      </span>
                      <span lang={entry.impact.noteLang ?? entry.textLang} className="min-w-0 font-bold wrap-anywhere">
                        {entry.impact.note}
                      </span>
                    </p>
                  ) : null}
                </li>
              ))}
            </ol>
          </>
        )}
      </Step>

      <Step number={3} id="decision-text" title={labels.decision} last>
        <div
          data-decision={decision.status}
          className={`rounded-lg border-2 bg-surface px-5 pt-4 pb-1 max-sm:px-4 ${draft ? "border-dashed border-line-strong" : "border-ink"}`}
        >
          <p className="mt-0 mb-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-muted">
            <DecisionStatus status={decision.status} label={labels.status} />
            <span>{labels.date}</span>
          </p>
          {labels.draftNote ? <p className="mt-0 mb-3 text-[0.9375rem] text-muted">{labels.draftNote}</p> : null}
          <MarkdownText body={decision.text} />
        </div>
      </Step>
    </div>
  );
}
