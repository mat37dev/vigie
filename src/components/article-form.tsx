"use client";

import { useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState } from "react";
import { saveArticle } from "@/app/[locale]/app/articles/actions";
import {
  ARTICLE_BODY_MAX_LENGTH,
  ARTICLE_FIELDS,
  ARTICLE_LANGS,
  ARTICLE_MAX_ITEMS,
  ARTICLE_SLUG_MAX_LENGTH,
  ARTICLE_TITLE_MAX_LENGTH,
  type ArticleErrorCode,
  type ArticleErrors,
  type ArticleField,
} from "@/articles/fields";
import type { ArticleFormValues } from "@/articles/form";
import { draftKey, dropNewArticleDraft } from "@/drafts/keeper";
import { plainText } from "@/drafts/version";
import { type CitableFormItem, type CitedFormItem, CitedItemsField } from "./cited-items-field";
import { DraftOffer } from "./draft-offer";
import { MarkdownField } from "./markdown-field";
import { type ConflictField, SaveConflict } from "./save-conflict";
import { SaveStatus } from "./save-status";
import { button, buttonPrimary, textInput } from "./ui";
import { useFormDraft } from "./use-form-draft";

export type ArticleFormProps = {
  /** The signed-in member: a local draft is theirs alone. */
  memberId: string;
  locale: string;
  articleId: number;
  published: boolean;
  /** The public address of the pack's articles, which the slug completes, such as `/fr/packs/salesforce/articles/`. */
  addressPrefix: string;
  initial: ArticleFormValues;
  /** Every item the article cites as saved, in its order. */
  items: CitedFormItem[];
  /** The retained items of the pack, which the search offers to cite. */
  candidates: CitableFormItem[];
};

const block = "m-0 flex min-w-0 flex-col gap-1.5 border-0 p-0";
const label = "text-[0.9375rem] font-bold";
const hint = "m-0 text-sm text-muted";

/** The limit an error message quotes, for the codes that have one. */
const LIMITS: Partial<Record<ArticleField, number>> = {
  title: ARTICLE_TITLE_MAX_LENGTH,
  slug: ARTICLE_SLUG_MAX_LENGTH,
  body: ARTICLE_BODY_MAX_LENGTH,
  items: ARTICLE_MAX_ITEMS,
};

/** Id of the control a field's error points to. */
function controlId(field: ArticleField): string {
  return field === "lang" ? `article-lang-${ARTICLE_LANGS[0]}` : `article-${field}`;
}

const text = (value: FormDataEntryValue | null) => (typeof value === "string" ? value : "");

function readForm(formData: FormData): ArticleFormValues {
  return {
    title: text(formData.get("title")),
    slug: formData.has("slug") ? text(formData.get("slug")) : null,
    body: text(formData.get("body")),
    lang: text(formData.get("lang")),
    items: formData.getAll("items").map(text),
  };
}

/**
 * The form of an article, built like the digest form: it posts to `saveArticle` and stays on the page, and the
 * answer of the server comes back as a status line, or with the error codes. What is typed is kept as a local draft
 * until it is saved.
 */
export function ArticleForm({ memberId, locale, articleId, published, addressPrefix, initial, items, candidates }: ArticleFormProps) {
  const t = useTranslations("ArticleForm");
  const drafts = useTranslations("Drafts");
  const conflicts = useTranslations("SaveConflict");
  const sheet = useTranslations("Sheet");
  // A published article's form sends no slug: it is the one the page was rendered with.
  const saved = useMemo(() => (published ? { ...initial, slug: null } : initial), [published, initial]);
  const draft = useFormDraft({ action: saveArticle, storageKey: draftKey(memberId, "article", articleId), saved, published, read: readForm });
  const { formRef, onSubmit, state, pending, canSubmit, byShortcut, start, conflict } = draft;

  useEffect(() => {
    try {
      dropNewArticleDraft(window.localStorage, memberId, initial.title);
    } catch {
      // Forbidden storage: there is no draft.
    }
  }, [memberId, initial.title]);

  // Saved with the keyboard: the member goes on writing, so the focus stays in the text and the notice comes to it.
  const inPlace = byShortcut && (state?.status === "done" || state?.status === "unchanged");
  const alertRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state && !inPlace) {
      alertRef.current?.focus();
    }
  }, [state, inPlace, conflict?.step]);

  const errors: ArticleErrors = state?.status === "invalid" && state.errors ? state.errors : {};
  const message = (field: ArticleField, code: ArticleErrorCode) => t(`errors.${field}.${code}`, { max: LIMITS[field] ?? 0 });
  const errorList = ARTICLE_FIELDS.flatMap((field) => {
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

  /** The fields in words, for the version of another member. */
  const inWords = (values: ArticleFormValues): ConflictField[] => {
    const titles = new Map([...candidates, ...items].map((item) => [item.id, item.title]));
    return [
      { name: "title", label: t("title"), text: values.title, lang: values.lang },
      ...(values.slug === null ? [] : [{ name: "slug", label: t("slug"), text: values.slug }]),
      { name: "lang", label: t("lang"), text: sheet(`langs.${values.lang === "fr" ? "fr" : "en"}`) },
      { name: "body", label: t("body"), text: plainText(values.body), lang: values.lang },
      { name: "items", label: t("items"), text: values.items.map((id) => titles.get(id) ?? id).join("\n") },
    ];
  };

  return (
    <form ref={formRef} onSubmit={onSubmit} noValidate className="flex flex-col gap-7">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="article" value={articleId} />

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

      <ArticleFields
        key={start.round}
        values={start.values}
        slug={initial.slug}
        published={published}
        addressPrefix={addressPrefix}
        errors={errors}
        items={items}
        candidates={candidates}
        message={message}
      />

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

type FieldsProps = Pick<ArticleFormProps, "published" | "addressPrefix" | "items" | "candidates"> & {
  values: ArticleFormValues;
  /** The address of the article as saved. */
  slug: string | null;
  errors: ArticleErrors;
  message: (field: ArticleField, code: ArticleErrorCode) => string;
};

function ArticleFields({ values, slug, published, addressPrefix, errors, items, candidates, message }: FieldsProps) {
  const t = useTranslations("ArticleForm");
  const sheet = useTranslations("Sheet");
  const [lang, setLang] = useState(values.lang);

  const error = (field: ArticleField) => {
    const code = errors[field];
    return code ? (
      <p id={`article-${field}-error`} className="m-0 text-sm font-bold text-error">
        <span className="sr-only">{t("errorPrefix")} </span>
        {message(field, code)}
      </p>
    ) : null;
  };
  const describedBy = (field: ArticleField, extra: string[]) => [...extra, ...(errors[field] ? [`article-${field}-error`] : [])].join(" ") || undefined;

  return (
    <>
      <div className={block}>
        <label htmlFor="article-title" className={label}>
          {t("title")}
        </label>
        {error("title")}
        <input
          id="article-title"
          name="title"
          defaultValue={values.title}
          maxLength={ARTICLE_TITLE_MAX_LENGTH}
          aria-invalid={errors.title ? true : undefined}
          aria-describedby={describedBy("title", [])}
          className={textInput}
        />
      </div>

      {published ? (
        // A published article keeps its address: the field is not sent, and the server keeps the slug anyway.
        <div className={block}>
          <p className={`${label} m-0`}>{t("slug")}</p>
          <p className={hint}>{t("slugLocked")}</p>
          <p data-slug className="m-0 font-mono text-[0.9375rem] wrap-anywhere">
            {addressPrefix}
            <strong>{slug}</strong>
          </p>
        </div>
      ) : (
        <div className={block}>
          <label htmlFor="article-slug" className={label}>
            {t("slug")}
          </label>
          <p id="article-slug-hint" className={`${hint} wrap-anywhere`}>
            {t("slugHint", { path: addressPrefix })}
          </p>
          {error("slug")}
          <input
            id="article-slug"
            name="slug"
            defaultValue={values.slug ?? ""}
            maxLength={ARTICLE_SLUG_MAX_LENGTH}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            aria-invalid={errors.slug ? true : undefined}
            aria-describedby={describedBy("slug", ["article-slug-hint"])}
            className={`${textInput} font-mono text-[0.9375rem]`}
          />
        </div>
      )}

      <fieldset className={block} aria-describedby={describedBy("lang", ["article-lang-hint"])}>
        <legend className={`${label} mb-1.5 p-0`}>{t("lang")}</legend>
        <p id="article-lang-hint" className={hint}>
          {t("langHint")}
        </p>
        {error("lang")}
        <div className="flex flex-wrap gap-x-6">
          {ARTICLE_LANGS.map((choice) => (
            <label key={choice} className="inline-flex min-h-11 cursor-pointer items-center gap-2.5">
              <input
                type="radio"
                id={`article-lang-${choice}`}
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
        id="article-body"
        name="body"
        label={t("body")}
        hint={t("bodyHint", { max: ARTICLE_BODY_MAX_LENGTH })}
        defaultValue={values.body}
        max={ARTICLE_BODY_MAX_LENGTH}
        lang={lang}
        error={error("body")}
        invalid={Boolean(errors.body)}
      />

      <CitedItemsField
        id="article-items"
        legend={t("items")}
        hint={t("itemsHint")}
        error={error("items")}
        invalid={Boolean(errors.items)}
        items={items}
        initial={values.items}
        candidates={candidates}
      />
    </>
  );
}
