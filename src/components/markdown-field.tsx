"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import { MarkdownText } from "./markdown-text";
import { textInput, toggleDivider, toggleGroup } from "./ui";
import { useReady } from "./use-ready";

const toggle =
  "inline-flex min-h-10 cursor-pointer items-center border-0 bg-transparent px-3.5 text-[0.9375rem] text-ink hover:bg-hover aria-pressed:bg-ink aria-pressed:font-bold aria-pressed:text-paper focus-visible:-outline-offset-3";

export type MarkdownFieldProps = {
  /** Id of the text area; its hint, error and count take it as a prefix. */
  id: string;
  name: string;
  label: string;
  hint: string;
  defaultValue: string;
  max: number;
  /** The language of the text, set on the preview so that it is read and hyphenated as such. */
  lang: string;
  /** The error message under the hint, if the server refused the text. */
  error?: ReactNode;
  invalid: boolean;
};

/**
 * A Markdown text area with a Write / Preview toggle and a character count, shared by the digest and article
 * forms. The preview uses the renderer of the public pages, so what the members see is what readers will.
 */
export function MarkdownField({ id, name, label, hint, defaultValue, max, lang, error, invalid }: MarkdownFieldProps) {
  const t = useTranslations("MarkdownField");
  const [body, setBody] = useState(defaultValue);
  const [preview, setPreview] = useState(false);
  const ready = useReady();

  return (
    <div className="m-0 flex min-w-0 flex-col gap-1.5 border-0 p-0">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <label htmlFor={id} className="text-[0.9375rem] font-bold">
          {label}
        </label>
        <div className={toggleGroup}>
          <button type="button" aria-pressed={!preview} onClick={() => setPreview(false)} className={toggle}>
            {t("write")}
          </button>
          <button type="button" aria-pressed={preview} onClick={() => setPreview(true)} className={`${toggle} ${toggleDivider}`}>
            {t("preview")}
          </button>
        </div>
      </div>
      <p id={`${id}-hint`} className="m-0 text-sm text-muted">
        {hint}
      </p>
      {error}
      {/* Hidden, not removed, while previewing: the text is still sent with the form. */}
      <textarea
        id={id}
        name={name}
        rows={18}
        value={body}
        onChange={(event) => setBody(event.currentTarget.value)}
        // React puts its own value back when it takes the page over: what is typed before would vanish.
        readOnly={!ready}
        hidden={preview}
        aria-invalid={invalid ? true : undefined}
        aria-describedby={[`${id}-hint`, `${id}-count`, ...(invalid ? [`${id}-error`] : [])].join(" ")}
        className={`${textInput} resize-y font-mono text-[0.9375rem] leading-normal`}
      />
      {preview ? (
        <section
          aria-label={t("previewLabel")}
          data-markdown-preview
          className="min-h-40 rounded-lg border-[1.5px] border-dashed border-line-strong bg-surface px-4 pt-3 pb-1"
        >
          {body.trim() === "" ? <p className="text-muted">{t("previewEmpty")}</p> : <MarkdownText body={body} lang={lang} />}
        </section>
      ) : null}
      <p id={`${id}-count`} className={`m-0 text-sm tabular-nums ${body.length > max ? "font-bold text-error" : "text-muted"}`}>
        {t("count", { count: body.length, max })}
      </p>
    </div>
  );
}
