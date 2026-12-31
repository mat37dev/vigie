"use client";

import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { createArticle } from "@/app/[locale]/app/articles/actions";
import { ARTICLE_LANGS, ARTICLE_TITLE_MAX_LENGTH } from "@/articles/fields";
import { draftKey } from "@/drafts/keeper";
import { DraftOffer } from "./draft-offer";
import { buttonPrimary, textInput } from "./ui";
import { useFormDraft } from "./use-form-draft";

type Props = {
  locale: string;
  packId: string;
  /** The signed-in member: a local draft is theirs alone. */
  memberId: string;
};

const text = (value: FormDataEntryValue | null) => (typeof value === "string" ? value : "");

/**
 * Starts an article: its title and its language. A valid one leads to the article's page, which erases the local
 * draft of this form; a refused title is said here.
 */
export function NewArticleForm({ locale, packId, memberId }: Props) {
  const t = useTranslations("Articles");
  const form = useTranslations("ArticleForm");
  const sheet = useTranslations("Sheet");
  const { saved, read } = useMemo(() => {
    const saved = { title: "", lang: locale };
    // Without a title there is nothing to lose, whatever the language chosen.
    const read = (formData: FormData) => {
      const title = text(formData.get("title"));
      return title.trim() === "" ? saved : { title, lang: text(formData.get("lang")) };
    };
    return { saved, read };
  }, [locale]);
  const draft = useFormDraft({ action: createArticle, storageKey: draftKey(memberId, "new-article", packId), saved, read });
  const { formRef, onSubmit, state, canSubmit, start } = draft;
  const titleError = state && "errors" in state ? state.errors?.title : undefined;

  return (
    <form ref={formRef} onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="pack" value={packId} />
      <DraftOffer {...draft} />
      {state && !titleError ? (
        <p role="alert" className="m-0 border-l-4 border-error bg-paper px-3.5 py-2 font-bold text-error">
          {form("failed")}
        </p>
      ) : null}
      <div key={`title-${start.round}`} className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor="new-article-title" className="text-[0.9375rem] font-bold">
          {t("newTitleLabel")}
        </label>
        {titleError ? (
          <p id="new-article-title-error" role="alert" className="m-0 text-sm font-bold text-error">
            <span className="sr-only">{form("errorPrefix")} </span>
            {form(`errors.title.${titleError === "too_long" ? "too_long" : "required"}`, { max: ARTICLE_TITLE_MAX_LENGTH })}
          </p>
        ) : null}
        <input
          id="new-article-title"
          name="title"
          defaultValue={start.values.title}
          maxLength={ARTICLE_TITLE_MAX_LENGTH}
          aria-invalid={titleError ? true : undefined}
          aria-describedby={titleError ? "new-article-title-error" : undefined}
          className={textInput}
        />
      </div>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <fieldset key={start.round} className="m-0 flex flex-wrap items-center gap-x-5 border-0 p-0">
          <legend className="mb-1 p-0 text-[0.9375rem] font-bold">{t("newLang")}</legend>
          {ARTICLE_LANGS.map((lang) => (
            <label key={lang} className="inline-flex min-h-11 cursor-pointer items-center gap-2.5">
              <input type="radio" name="lang" value={lang} defaultChecked={lang === start.values.lang} className="size-5 accent-ink" />
              {sheet(`langs.${lang}`)}
            </label>
          ))}
        </fieldset>
        <button type="submit" disabled={!canSubmit} className={`${buttonPrimary} disabled:cursor-wait disabled:opacity-60`}>
          {t("create")}
        </button>
      </div>
    </form>
  );
}
