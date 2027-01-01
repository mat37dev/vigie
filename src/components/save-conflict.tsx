"use client";

import { useLocale, useTranslations } from "next-intl";
import type { RefObject } from "react";
import type { DraftValues } from "@/drafts/version";
import { button } from "./ui";
import type { FormConflict, FormDraft } from "./use-form-draft";

/** A field of the document as the conflict shows it: its name, and its value in words. */
export type ConflictField = { name: string; label: string; text: string; lang?: string };

type Props<V extends DraftValues> = Pick<FormDraft<V, unknown>, "replaceTheirs" | "takeTheirs" | "pending"> & {
  conflict: FormConflict<V>;
  /** What the member sent, and what the server holds: only the fields that differ are shown. */
  mine: ConflictField[];
  theirs: ConflictField[];
  /** What replacing does beyond the text, such as showing it on the public page. */
  note?: string;
  /** Takes the focus when the server answers. */
  noticeRef: RefObject<HTMLDivElement | null>;
};

/**
 * Says that another member saved the document meanwhile, and who; shows what differs in their version, and lets the
 * member replace it or take it. Once their version is in the form, only says so.
 */
export function SaveConflict<V extends DraftValues>({ conflict, mine, theirs, note, noticeRef, pending, replaceTheirs, takeTheirs }: Props<V>) {
  const t = useTranslations("SaveConflict");
  const locale = useLocale();
  const values = {
    known: conflict.savedBy === null ? "no" : "yes",
    name: conflict.savedBy ?? "",
    date: new Intl.DateTimeFormat(locale, { dateStyle: "long", timeStyle: "short" }).format(conflict.savedAt),
  };
  if (conflict.step !== "open") {
    return (
      <div ref={noticeRef} tabIndex={-1} role="status" data-save-conflict={conflict.step} className="border-l-4 border-line-strong bg-surface px-4 py-3">
        <p className="m-0 font-bold">{t(conflict.step, values)}</p>
      </div>
    );
  }

  const differing = theirs.filter((field) => field.text !== mine.find(({ name }) => name === field.name)?.text);
  return (
    <section aria-label={t("label")} data-save-conflict="open" className="border-l-4 border-error bg-surface px-4 py-3">
      <div ref={noticeRef} tabIndex={-1} role="alert">
        <p className="m-0 font-bold text-error">{t("open", values)}</p>
        <p className="mt-1 mb-0">{t("kept")}</p>
      </div>
      <h2 className="mt-4 mb-2 font-sans text-base font-bold tracking-normal">{t("differs")}</h2>
      <dl className="m-0 flex flex-col gap-3">
        {differing.map(({ name, label, text, lang }) => (
          <div key={name} data-theirs={name}>
            <dt className="text-sm font-bold text-muted">{label}</dt>
            <dd
              // A long text scrolls in its place, with the keyboard too.
              tabIndex={0}
              lang={lang}
              className="mt-1 ml-0 max-h-72 overflow-y-auto rounded-lg border border-line bg-paper px-3 py-2 whitespace-pre-wrap wrap-anywhere"
            >
              {text === "" ? <span className="text-muted">{t("empty")}</span> : text}
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-4 mb-0">{t("help")}</p>
      {note ? <p className="mt-1 mb-0">{note}</p> : null}
      <div className="mt-3 flex flex-wrap gap-3">
        <button type="button" onClick={takeTheirs} disabled={pending} className={`${button} disabled:cursor-wait disabled:opacity-60`}>
          {t("take")}
        </button>
        <button type="button" onClick={replaceTheirs} disabled={pending} className={`${button} disabled:cursor-wait disabled:opacity-60`}>
          {t("replace")}
        </button>
      </div>
    </section>
  );
}
