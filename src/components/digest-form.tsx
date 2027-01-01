"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { saveDigest } from "@/app/[locale]/app/digests/actions";
import {
  DIGEST_BODY_MAX_LENGTH,
  DIGEST_FIELDS,
  DIGEST_LANGS,
  DIGEST_TITLE_MAX_LENGTH,
  type DigestErrorCode,
  type DigestErrors,
  type DigestField,
} from "@/digests/fields";
import type { DigestFormValues } from "@/digests/form";
import { draftKey } from "@/drafts/keeper";
import { plainText } from "@/drafts/version";
import { type CitedFormItem, CitedItemsField } from "./cited-items-field";
import { DraftOffer } from "./draft-offer";
import { MarkdownField } from "./markdown-field";
import { type ConflictField, SaveConflict } from "./save-conflict";
import { SaveStatus } from "./save-status";
import { button, buttonPrimary, textInput } from "./ui";
import { useFormDraft } from "./use-form-draft";

/** An item the digest cites, with what the form shows of it. */
export type DigestFormItem = CitedFormItem;

export type DigestFormProps = {
  /** The signed-in member: a local draft is theirs alone. */
  memberId: string;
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

/** The limit an error message quotes, for the codes that have one. */
const LIMITS: Partial<Record<DigestField, number>> = { title: DIGEST_TITLE_MAX_LENGTH, body: DIGEST_BODY_MAX_LENGTH };

/** Id of the control a field's error points to. */
function controlId(field: DigestField): string {
  return field === "lang" ? `digest-lang-${DIGEST_LANGS[0]}` : field === "items" ? "digest-items" : `digest-${field}`;
}

const text = (value: FormDataEntryValue | null) => (typeof value === "string" ? value : "");

function readForm(formData: FormData): DigestFormValues {
  return {
    title: text(formData.get("title")),
    body: text(formData.get("body")),
    lang: text(formData.get("lang")),
    items: formData.getAll("items").map(text),
  };
}

/**
 * The form of a digest. It posts to `saveDigest` and stays on the page: the answer of the server comes back as
 * a status line, or with the error codes. What is typed is kept as a local draft until it is saved.
 */
export function DigestForm({ memberId, locale, digestId, published, initial, items }: DigestFormProps) {
  const t = useTranslations("DigestForm");
  const drafts = useTranslations("Drafts");
  const conflicts = useTranslations("SaveConflict");
  const sheet = useTranslations("Sheet");
  const draft = useFormDraft({ action: saveDigest, storageKey: draftKey(memberId, "digest", digestId), saved: initial, published, read: readForm });
  const { formRef, onSubmit, state, pending, canSubmit, byShortcut, start, conflict } = draft;

  // Saved with the keyboard: the member goes on writing, so the focus stays in the text and the notice comes to it.
  const inPlace = byShortcut && (state?.status === "done" || state?.status === "unchanged");
  const alertRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state && !inPlace) {
      alertRef.current?.focus();
    }
  }, [state, inPlace, conflict?.step]);

  const errors: DigestErrors = state?.status === "invalid" && state.errors ? state.errors : {};
  const message = (field: DigestField, code: DigestErrorCode) => t(`errors.${field}.${code}`, { max: LIMITS[field] ?? 0 });
  const errorList = DIGEST_FIELDS.flatMap((field) => {
    const code = errors[field];
    return code ? [{ field, text: message(field, code) }] : [];
  });
  const notice =
    state === null || conflict
      ? null
      : errorList.length > 0
        ? { kind: "error", text: t("errorSummary", { count: errorList.length }) }
        : state.status === "done"
          ? { kind: "ok", text: t(state.outcome) }
          : state.status === "unchanged"
            ? { kind: "ok", text: t("unchanged") }
            : { kind: "error", text: t(state.status === "missing" ? "missing" : "failed") };

  // An item that another member removed meanwhile is no longer given by the page, but what is typed here may cite it.
  const [known, setKnown] = useState(items);
  const unknown = items.filter((item) => !known.some(({ id }) => id === item.id));
  if (unknown.length > 0) {
    setKnown([...known, ...unknown]);
  }
  const removedSince = known.filter(({ id }) => start.values.items.includes(id) && !items.some((item) => item.id === id));

  /** The fields in words, for the version of another member. */
  const inWords = (values: DigestFormValues): ConflictField[] => {
    const titles = new Map([...known, ...items].map((item) => [item.id, item.title]));
    return [
      { name: "title", label: t("title"), text: values.title, lang: values.lang },
      { name: "lang", label: t("lang"), text: sheet(`langs.${values.lang === "fr" ? "fr" : "en"}`) },
      { name: "body", label: t("body"), text: plainText(values.body), lang: values.lang },
      { name: "items", label: t("items"), text: values.items.map((id) => titles.get(id) ?? id).join("\n") },
    ];
  };

  return (
    <form ref={formRef} onSubmit={onSubmit} noValidate className="flex flex-col gap-7">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="digest" value={digestId} />

      <DraftOffer {...draft} />

      {conflict && state && "values" in state ? (
        <SaveConflict
          {...draft}
          conflict={conflict}
          mine={inWords(state.values)}
          theirs={inWords(conflict.saved)}
          note={conflicts(conflict.published ? "notePublished" : "noteDraft")}
          noticeRef={alertRef}
        />
      ) : null}

      {notice && !inPlace ? (
        <div
          ref={alertRef}
          tabIndex={-1}
          role={notice.kind === "error" ? "alert" : "status"}
          className={`border-l-4 bg-surface px-4 py-3 ${notice.kind === "error" ? "border-error" : "border-ok"}`}
        >
          <p className={`m-0 font-bold ${notice.kind === "error" ? "text-error" : ""}`}>{notice.text}</p>
          {state?.status === "done" && state.discord === "failed" ? (
            // Published all the same: the post is only reported, so the member can share the link by hand.
            <p data-discord-failed className="mt-1.5 mb-0 border-t border-line pt-1.5 text-error">
              {t("discordFailed")}
            </p>
          ) : null}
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

      <DigestFields key={start.round} values={start.values} errors={errors} items={[...items, ...removedSince]} message={message} />

      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-6">
        {/* Two buttons send the form, so neither changes its label while it is sent: a line after them says so. */}
        {published ? (
          <button type="submit" name="intent" value="save" disabled={!canSubmit} className={`${buttonPrimary} disabled:cursor-wait disabled:opacity-60`}>
            {t("saveCorrection")}
          </button>
        ) : (
          <>
            <button type="submit" name="intent" value="publish" disabled={!canSubmit} className={`${buttonPrimary} disabled:cursor-wait disabled:opacity-60`}>
              {t("publish")}
            </button>
            <button type="submit" name="intent" value="save" disabled={!canSubmit} className={`${button} disabled:cursor-wait disabled:opacity-60`}>
              {t("saveDraft")}
            </button>
          </>
        )}
        {pending ? <span className="text-[0.9375rem] text-muted">{t("saving")}</span> : null}
        <p className="m-0 w-full text-sm text-muted">{drafts("hint")}</p>
      </div>
      <SaveStatus text={byShortcut && pending ? t("saving") : inPlace && notice ? notice.text : null} />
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
  const [lang, setLang] = useState(values.lang);

  const error = (field: DigestField) => {
    const code = errors[field];
    return code ? (
      <p id={`digest-${field}-error`} className="m-0 text-sm font-bold text-error">
        <span className="sr-only">{t("errorPrefix")} </span>
        {message(field, code)}
      </p>
    ) : null;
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
          aria-invalid={errors.title ? true : undefined}
          aria-describedby={errors.title ? "digest-title-error" : undefined}
          className={textInput}
        />
      </div>

      <fieldset className={block} aria-describedby={["digest-lang-hint", ...(errors.lang ? ["digest-lang-error"] : [])].join(" ")}>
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

      <MarkdownField
        id="digest-body"
        name="body"
        label={t("body")}
        hint={t("bodyHint", { max: DIGEST_BODY_MAX_LENGTH })}
        defaultValue={values.body}
        max={DIGEST_BODY_MAX_LENGTH}
        lang={lang}
        error={error("body")}
        invalid={Boolean(errors.body)}
      />

      <CitedItemsField
        id="digest-items"
        legend={t("items")}
        hint={t("itemsHint")}
        error={error("items")}
        invalid={Boolean(errors.items)}
        items={items}
        initial={values.items}
      />
    </>
  );
}
