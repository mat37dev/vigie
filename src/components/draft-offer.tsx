"use client";

import { useLocale, useTranslations } from "next-intl";
import { useRef } from "react";
import type { DraftValues } from "@/drafts/version";
import type { FormDraft } from "./use-form-draft";
import { button } from "./ui";

type Props = Pick<FormDraft<DraftValues, unknown>, "offer" | "outcome" | "restore" | "discard">;

/**
 * Offers the local draft of a form, before its first field: a sentence announced by screen readers, then two
 * buttons. The live region is always there, since one added with its text may not be announced; it takes the focus
 * once the buttons are gone.
 */
export function DraftOffer({ offer, outcome, restore, discard }: Props) {
  const t = useTranslations("Drafts");
  const locale = useLocale();
  const statusRef = useRef<HTMLDivElement>(null);
  const answer = (act: () => void) => () => {
    act();
    statusRef.current?.focus();
  };

  return (
    <div data-draft-offer={offer ? "" : undefined} className={offer || outcome ? "border-l-4 border-line-strong bg-surface px-4 py-3" : "sr-only"}>
      <div ref={statusRef} role="status" tabIndex={-1}>
        {outcome ? <p className="m-0 font-bold">{t(outcome)}</p> : null}
        {offer ? (
          <>
            <p className="m-0 font-bold">
              {t("offer", { date: new Intl.DateTimeFormat(locale, { dateStyle: "long", timeStyle: "short" }).format(offer.savedAt) })}
            </p>
            <p className="mt-1 mb-0">{t(offer.outdated ? "offerOutdated" : "offerHelp")}</p>
          </>
        ) : null}
      </div>
      {offer ? (
        <div className="mt-3 flex flex-wrap gap-3">
          <button type="button" onClick={answer(restore)} className={button}>
            {t("restore")}
          </button>
          <button type="button" onClick={answer(discard)} className={button}>
            {t("discard")}
          </button>
        </div>
      ) : null}
    </div>
  );
}
