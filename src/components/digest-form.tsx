"use client";

import { useTranslations } from "next-intl";
import { useActionState, useEffect, useRef, useState } from "react";
import { type DigestActionState, type DigestFormValues, saveDigest } from "@/app/[locale]/app/digests/actions";
import {
  DIGEST_BODY_MAX_LENGTH,
  DIGEST_FIELDS,
  DIGEST_LANGS,
  DIGEST_TITLE_MAX_LENGTH,
  type DigestErrorCode,
  type DigestErrors,
  type DigestField,
} from "@/digests/fields";
import { DigestMarkdown } from "./digest-markdown";
import { button, buttonPrimary, textButton, textInput, toggleDivider, toggleGroup } from "./ui";

/** An item the digest cites, with what the form shows of it. */
export type DigestFormItem = { id: string; title: string; axis: string | null; retained: boolean };

export type DigestFormProps = {
  locale: string;
  digestId: number;
  published: boolean;
  initial: DigestFormValues;
  /** Every item the digest cites as saved, in its order; the form may reorder or remove them, not add any. */
  items: DigestFormItem[];
};

const block = "m-0 flex min-w-0 flex-col gap-1.5 border-0 p-0";
const label = "text-[0.9375rem] font-bold";
const hint = "m-0 text-sm text-muted";
const toggle =
  "inline-flex min-h-10 cursor-pointer items-center border-0 bg-transparent px-3.5 text-[0.9375rem] text-ink hover:bg-hover aria-pressed:bg-ink aria-pressed:font-bold aria-pressed:text-paper focus-visible:-outline-offset-3";

/** The limit an error message quotes, for the codes that have one. */
const LIMITS: Partial<Record<DigestField, number>> = { title: DIGEST_TITLE_MAX_LENGTH, body: DIGEST_BODY_MAX_LENGTH };

/** Id of the control a field's error points to. */
function controlId(field: DigestField): string {
  return field === "lang" ? `digest-lang-${DIGEST_LANGS[0]}` : field === "items" ? "digest-items" : `digest-${field}`;
}

/**
 * The form of a digest. It posts to `saveDigest` and stays on the page: the answer of the server comes back as
 * a status line, or with the error codes and the values typed, which the fields start again from.
 */
export function DigestForm({ locale, digestId, published, initial, items }: DigestFormProps) {
  const t = useTranslations("DigestForm");
  const [state, formAction, pending] = useActionState<DigestActionState | null, FormData>(saveDigest, null);
  // Each answer of the server remounts the fields, so they start from what it sent back.
  const [seen, setSeen] = useState(state);
  const [round, setRound] = useState(0);
  if (state !== seen) {
    setSeen(state);
    setRound(round + 1);
  }

  const alertRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state) {
      alertRef.current?.focus();
    }
  }, [state]);

  const errors: DigestErrors = state?.status === "invalid" && state.errors ? state.errors : {};
  const message = (field: DigestField, code: DigestErrorCode) => t(`errors.${field}.${code}`, { max: LIMITS[field] ?? 0 });
  const errorList = DIGEST_FIELDS.flatMap((field) => {
    const code = errors[field];
    return code ? [{ field, text: message(field, code) }] : [];
  });
  const notice =
    state === null
      ? null
      : errorList.length > 0
        ? { kind: "error", text: t("errorSummary", { count: errorList.length }) }
        : state.status === "done"
          ? { kind: "ok", text: t(state.outcome) }
          : state.status === "unchanged"
            ? { kind: "ok", text: t("unchanged") }
            : { kind: "error", text: t(state.status === "missing" ? "missing" : "failed") };

  return (
    <form action={formAction} noValidate className="flex flex-col gap-7">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="digest" value={digestId} />

      {notice ? (
        <div
          ref={alertRef}
          tabIndex={-1}
          role={notice.kind === "error" ? "alert" : "status"}
          className={`border-l-4 bg-surface px-4 py-3 ${notice.kind === "error" ? "border-error" : "border-ok"}`}
        >
          <p className={`m-0 font-bold ${notice.kind === "error" ? "text-error" : ""}`}>{notice.text}</p>
          {errorList.length > 0 ? (
            <ul className="mt-1.5 mb-0 pl-5">
              {errorList.map(({ field, text }) => (
                <li key={field}>
                  <a href={`#${controlId(field)}`} className="text-error underline">
                    {text}
                  </a>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <DigestFields key={round} values={state?.values ?? initial} errors={errors} items={items} message={message} />

      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-6">
        {/* Two buttons send the form, so neither changes its label while it is sent: a line after them says so. */}
        {published ? (
          <button type="submit" name="intent" value="save" disabled={pending} className={`${buttonPrimary} disabled:cursor-wait`}>
            {t("saveCorrection")}
          </button>
        ) : (
          <>
            <button type="submit" name="intent" value="publish" disabled={pending} className={`${buttonPrimary} disabled:cursor-wait`}>
              {t("publish")}
            </button>
            <button type="submit" name="intent" value="save" disabled={pending} className={`${button} disabled:cursor-wait`}>
              {t("saveDraft")}
            </button>
          </>
        )}
        {pending ? <span className="text-[0.9375rem] text-muted">{t("saving")}</span> : null}
      </div>
    </form>
  );
}

type FieldsProps = {
  values: DigestFormValues;
  errors: DigestErrors;
  items: DigestFormItem[];
  message: (field: DigestField, code: DigestErrorCode) => string;
};

function DigestFields({ values, errors, items, message }: FieldsProps) {
  const t = useTranslations("DigestForm");
  const sheet = useTranslations("Sheet");
  const [body, setBody] = useState(values.body);
  const [lang, setLang] = useState(values.lang);
  const [preview, setPreview] = useState(false);
  const known = new Map(items.map((item) => [item.id, item]));
  // The cited items in their order; the removed ones stay listed below, so a removal can be undone.
  const [order, setOrder] = useState(() => values.items.filter((id) => known.has(id)));
  const removed = items.filter((item) => !order.includes(item.id));

  const invalid = (field: DigestField) => (errors[field] ? true : undefined);
  const describedBy = (field: DigestField, extra: string[] = []) =>
    [`digest-${field}-hint`, ...extra, ...(errors[field] ? [`digest-${field}-error`] : [])].join(" ");
  const error = (field: DigestField) => {
    const code = errors[field];
    return code ? (
      <p id={`digest-${field}-error`} className="m-0 text-sm font-bold text-error">
        <span className="sr-only">{t("errorPrefix")} </span>
        {message(field, code)}
      </p>
    ) : null;
  };
  const move = (index: number, by: number) => {
    const next = [...order];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    setOrder(next);
  };

  return (
    <>
      <div className={block}>
        <label htmlFor="digest-title" className={label}>
          {t("title")}
        </label>
        {error("title")}
        <input
          id="digest-title"
          name="title"
          defaultValue={values.title}
          maxLength={DIGEST_TITLE_MAX_LENGTH}
          aria-invalid={invalid("title")}
          aria-describedby={errors.title ? "digest-title-error" : undefined}
          className={textInput}
        />
      </div>

      <fieldset className={block} aria-describedby={describedBy("lang")}>
        <legend className={`${label} mb-1.5 p-0`}>{t("lang")}</legend>
        <p id="digest-lang-hint" className={hint}>
          {t("langHint")}
        </p>
        {error("lang")}
        <div className="flex flex-wrap gap-x-6">
          {DIGEST_LANGS.map((choice) => (
            <label key={choice} className="inline-flex min-h-11 cursor-pointer items-center gap-2.5">
              <input
                type="radio"
                id={`digest-lang-${choice}`}
                name="lang"
                value={choice}
                defaultChecked={values.lang === choice}
                onChange={() => setLang(choice)}
                className="size-5 shrink-0 cursor-pointer accent-ink"
              />
              {sheet(`langs.${choice}`)}
            </label>
          ))}
        </div>
      </fieldset>

      <div className={block}>
        <div className="flex flex-wrap items-end justify-between gap-2">
          <label htmlFor="digest-body" className={label}>
            {t("body")}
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
        <p id="digest-body-hint" className={hint}>
          {t("bodyHint", { max: DIGEST_BODY_MAX_LENGTH })}
        </p>
        {error("body")}
        {/* Hidden, not removed, while previewing: the text is still sent with the form. */}
        <textarea
          id="digest-body"
          name="body"
          rows={18}
          value={body}
          onChange={(event) => setBody(event.currentTarget.value)}
          hidden={preview}
          aria-invalid={invalid("body")}
          aria-describedby={describedBy("body", ["digest-body-count"])}
          className={`${textInput} resize-y font-mono text-[0.9375rem] leading-normal`}
        />
        {preview ? (
          <section
            aria-label={t("previewLabel")}
            data-digest-preview
            className="min-h-40 rounded-lg border-[1.5px] border-dashed border-line-strong bg-surface px-4 pt-3 pb-1"
          >
            {body.trim() === "" ? <p className="text-muted">{t("previewEmpty")}</p> : <DigestMarkdown body={body} lang={lang} />}
          </section>
        ) : null}
        <p
          id="digest-body-count"
          className={`m-0 text-sm tabular-nums ${body.length > DIGEST_BODY_MAX_LENGTH ? "font-bold text-error" : "text-muted"}`}
        >
          {t("bodyCount", { count: body.length, max: DIGEST_BODY_MAX_LENGTH })}
        </p>
      </div>

      <fieldset id="digest-items" tabIndex={-1} className={block} aria-describedby={describedBy("items")}>
        <legend className={`${label} mb-1.5 p-0`}>{t("items")}</legend>
        <p id="digest-items-hint" className={hint}>
          {t("itemsHint")}
        </p>
        {error("items")}
        {order.map((id) => (
          <input key={id} type="hidden" name="items" value={id} />
        ))}
        {items.length === 0 ? (
          <p className="m-0">{t("noItems")}</p>
        ) : (
          <ol className="m-0 list-none border-t border-line p-0">
            {order.map((id, index) => {
              const item = known.get(id);
              return item ? (
                <li key={id} data-cited={id} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line py-2.5">
                  <span aria-hidden="true" className="w-6 text-right text-sm text-muted tabular-nums">
                    {index + 1}.
                  </span>
                  <CitedText item={item} notRetained={t("notRetained")} />
                  <span className="ml-auto flex gap-3">
                    <button
                      type="button"
                      disabled={index === 0}
                      onClick={() => move(index, -1)}
                      aria-label={t("moveUpItem", { title: item.title })}
                      className={`${textButton} disabled:cursor-default disabled:opacity-40`}
                    >
                      {t("moveUp")}
                    </button>
                    <button
                      type="button"
                      disabled={index === order.length - 1}
                      onClick={() => move(index, 1)}
                      aria-label={t("moveDownItem", { title: item.title })}
                      className={`${textButton} disabled:cursor-default disabled:opacity-40`}
                    >
                      {t("moveDown")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setOrder(order.filter((other) => other !== id))}
                      aria-label={t("removeItem", { title: item.title })}
                      className={textButton}
                    >
                      {t("remove")}
                    </button>
                  </span>
                </li>
              ) : null;
            })}
            {removed.map((item) => (
              <li key={item.id} data-removed={item.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line py-2.5 text-muted">
                <span className="w-6" />
                <span className="min-w-0 flex-1 line-through wrap-anywhere">{item.title}</span>
                <span className="text-sm">{t("removed")}</span>
                <button
                  type="button"
                  onClick={() => setOrder([...order, item.id])}
                  aria-label={t("restoreItem", { title: item.title })}
                  className={textButton}
                >
                  {t("restore")}
                </button>
              </li>
            ))}
          </ol>
        )}
      </fieldset>
    </>
  );
}

function CitedText({ item, notRetained }: { item: DigestFormItem; notRetained: string }) {
  return (
    <span className="min-w-0 flex-1 wrap-anywhere">
      <span className="font-bold">{item.title}</span>
      {item.axis ? <span className="ml-2 rounded bg-chip px-2 py-px text-[0.8125rem]">{item.axis}</span> : null}
      {item.retained ? null : <span className="block text-sm text-error">{notRetained}</span>}
    </span>
  );
}
