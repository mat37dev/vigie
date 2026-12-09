"use client";

import { useTranslations } from "next-intl";
import { useActionState, useEffect, useRef, useState } from "react";
import { review, type ReviewActionState, type ReviewIntent } from "@/app/[locale]/app/items/[id]/actions";
import { REVIEW_NOTE_MAX_LENGTH } from "@/reviews/fields";
import { button, textInput } from "./ui";

/** The open review request of the sheet, as the page shows it: names and dates already written out. */
export type OpenReview = {
  id: number;
  /** Whether the signed-in member made the request. */
  mine: boolean;
  /** Name of the member who asked; null for a deleted account. */
  requesterName: string | null;
  dateLabel: string;
  note: string;
};

export type ReviewPanelProps = {
  locale: string;
  itemId: number;
  open: OpenReview | null;
};

const label = "text-[0.9375rem] font-bold";
const hint = "m-0 text-sm text-muted";

/**
 * The part of the review section that changes with the request: a form to ask for a review, the member's own
 * open request with a button to withdraw it, or another member's request with a form to answer it. Every form
 * posts to the `review` action; the page re-renders with the new state, and a refusal comes back here with the
 * note typed, focused as an alert.
 */
export function ReviewPanel({ locale, itemId, open }: ReviewPanelProps) {
  const t = useTranslations("Review");
  const [state, formAction, pending] = useActionState<ReviewActionState | null, FormData>(review, null);
  // Each answer of the server remounts the note field: empty after a success, with the note typed otherwise.
  const [seen, setSeen] = useState(state);
  const [round, setRound] = useState(0);
  if (state !== seen) {
    setSeen(state);
    setRound(round + 1);
  }

  const alertRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state && state.status !== "done") {
      alertRef.current?.focus();
    }
  }, [state]);

  function message(failed: ReviewActionState): string {
    if (failed.status === "unchanged") {
      return t(`unchanged.${failed.intent}`);
    }
    if (failed.status === "not_allowed" && failed.intent !== "request") {
      return t(`notAllowed.${failed.intent}`);
    }
    return t("failed");
  }

  const tooLong = state?.status === "invalid" && "errors" in state && state.errors.note === "too_long";
  const alert = !state || state.status === "done" ? null : tooLong ? t("tooLong", { max: REVIEW_NOTE_MAX_LENGTH }) : message(state);
  const note = state && state.status !== "done" ? (state.note ?? "") : "";

  const hidden = (intent: ReviewIntent) => (
    <>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="item" value={itemId} />
      <input type="hidden" name="intent" value={intent} />
      {open ? <input type="hidden" name="review" value={open.id} /> : null}
    </>
  );

  const noteField = (name: "requestNote" | "answerNote") => (
    <div className="flex flex-col gap-1.5">
      <label htmlFor="review-note" className={label}>
        {t(name)} <span className="font-normal text-muted">{t("optional")}</span>
      </label>
      <p id="review-note-hint" className={hint}>
        {t("noteHint", { max: REVIEW_NOTE_MAX_LENGTH })}
      </p>
      {tooLong ? (
        <p id="review-note-error" className="m-0 text-sm font-bold text-error">
          <span className="sr-only">{t("errorPrefix")} </span>
          {t("tooLong", { max: REVIEW_NOTE_MAX_LENGTH })}
        </p>
      ) : null}
      <textarea
        key={round}
        id="review-note"
        name="note"
        rows={3}
        defaultValue={note}
        aria-invalid={tooLong ? true : undefined}
        aria-describedby={tooLong ? "review-note-hint review-note-error" : "review-note-hint"}
        className={`${textInput} resize-y`}
      />
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      {alert ? (
        <div ref={alertRef} tabIndex={-1} role="alert" className="border-l-4 border-error bg-surface px-4 py-3">
          <p className="m-0 font-bold text-error">{alert}</p>
        </div>
      ) : null}

      {open === null ? (
        <form action={formAction} noValidate className="flex flex-col gap-4">
          {hidden("request")}
          {noteField("requestNote")}
          <div>
            <button type="submit" disabled={pending} className={`${button} disabled:cursor-wait`}>
              {pending ? t("sending") : t("submitRequest")}
            </button>
          </div>
        </form>
      ) : (
        <div data-open-review className="rounded-lg border border-line-strong bg-surface p-5 max-sm:p-4">
          <p className="mt-0 mb-2 font-bold">
            {open.mine
              ? t("requestedOn", { date: open.dateLabel })
              : open.requesterName === null
                ? t("requestedByUnknown", { date: open.dateLabel })
                : t("requestedBy", { name: open.requesterName, date: open.dateLabel })}
          </p>
          <p className="mt-0 mb-1 text-sm text-muted">{t(open.mine ? "yourNote" : "theirNote")}</p>
          <p className="mt-0 mb-4 whitespace-pre-line wrap-anywhere">
            {open.note === "" ? <span className="text-muted">{t("noNote")}</span> : open.note}
          </p>
          {open.mine ? (
            <form action={formAction} className="flex flex-col gap-3">
              {hidden("withdraw")}
              <p className={hint}>{t("waiting")}</p>
              <div>
                <button type="submit" disabled={pending} className={`${button} disabled:cursor-wait`}>
                  {pending ? t("sending") : t("withdraw")}
                </button>
              </div>
            </form>
          ) : (
            <form action={formAction} noValidate className="flex flex-col gap-4 border-t border-line pt-4">
              {hidden("answer")}
              {noteField("answerNote")}
              <div>
                <button type="submit" disabled={pending} className={`${button} disabled:cursor-wait`}>
                  {pending ? t("sending") : t("submitAnswer")}
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
