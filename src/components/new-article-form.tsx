"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { createArticle, type NewArticleState } from "@/app/[locale]/app/articles/actions";
import { ARTICLE_LANGS, ARTICLE_TITLE_MAX_LENGTH } from "@/articles/fields";
import { buttonPrimary, textInput } from "./ui";

/**
 * Starts an article: its title and its language. A valid one leads to the article's page; a refused title
 * comes back here with the values typed.
 */
export function NewArticleForm({ locale, packId }: { locale: string; packId: string }) {
  const t = useTranslations("Articles");
  const form = useTranslations("ArticleForm");
  const sheet = useTranslations("Sheet");
  const [state, formAction, pending] = useActionState<NewArticleState | null, FormData>(createArticle, null);
  const titleError = state?.errors?.title;
  const values = state?.values ?? { title: "", lang: locale };

  return (
    <form action={formAction} noValidate className="flex flex-col gap-4">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="pack" value={packId} />
      {state && !titleError ? (
        <p role="alert" className="m-0 border-l-4 border-error bg-paper px-3.5 py-2 font-bold text-error">
          {form("failed")}
        </p>
      ) : null}
      <div className="flex min-w-0 flex-col gap-1.5">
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
          defaultValue={values.title}
          maxLength={ARTICLE_TITLE_MAX_LENGTH}
          aria-invalid={titleError ? true : undefined}
          aria-describedby={titleError ? "new-article-title-error" : undefined}
          className={textInput}
        />
      </div>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <fieldset className="m-0 flex flex-wrap items-center gap-x-5 border-0 p-0">
          <legend className="mb-1 p-0 text-[0.9375rem] font-bold">{t("newLang")}</legend>
          {ARTICLE_LANGS.map((lang) => (
            <label key={lang} className="inline-flex min-h-11 cursor-pointer items-center gap-2.5">
              <input type="radio" name="lang" value={lang} defaultChecked={lang === values.lang} className="size-5 accent-ink" />
              {sheet(`langs.${lang}`)}
            </label>
          ))}
        </fieldset>
        <button type="submit" disabled={pending} className={`${buttonPrimary} disabled:cursor-wait`}>
          {t("create")}
        </button>
      </div>
    </form>
  );
}
