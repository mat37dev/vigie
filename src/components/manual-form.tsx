"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import { type ReactNode, useActionState, useEffect, useRef, useState } from "react";
import { addLink, type AddLinkState } from "@/app/[locale]/app/add/actions";
import {
  LANG_CHOICES,
  type ManualErrorCode,
  type ManualErrors,
  type ManualField,
  type ManualFormValues,
  MANUAL_FIELDS,
  SOURCE_LABEL_MAX_LENGTH,
  TITLE_MAX_LENGTH,
} from "@/manual/fields";
import { manualErrorMessage } from "@/manual/form";
import { button, buttonPrimary, textInput } from "./ui";

type PackOption = { id: string; name: string; axes: { id: string; name: string }[] };

export type ManualFormProps = {
  locale: string;
  /** Where to go back to, already checked by `safeReturnTo`. */
  returnTo: string;
  /** Every pack, with the names of the pack and its axes in the interface language. */
  packs: PackOption[];
  initial: ManualFormValues;
};

const block = "m-0 flex min-w-0 flex-col gap-1.5 border-0 p-0";
const label = "text-[0.9375rem] font-bold";
const hint = "m-0 text-sm text-muted";
const choice = "inline-flex min-h-11 cursor-pointer items-center gap-2.5";
const mark = "size-5 shrink-0 cursor-pointer accent-ink";

/** The item page of a duplicate keeps the way back. */
function itemPath(locale: string, itemId: number, returnTo: string): string {
  return `/${locale}/app/items/${itemId}?${new URLSearchParams({ returnTo })}`;
}

/** Id of the control a field's error points to: the field itself, or the first choice of the language group. */
function controlId(field: ManualField): string {
  return field === "lang" ? `add-lang-${LANG_CHOICES[0]}` : `add-${field}`;
}

/** The ids describing a field: its hint, then its error when it has one, then any extra note. */
function describedBy(field: ManualField, errors: ManualErrors, extra: string[] = []): string {
  return [`add-${field}-hint`, ...(errors[field] ? [`add-${field}-error`] : []), ...extra].join(" ");
}

/**
 * The form that adds an item by hand. It posts to `addLink`; an added item is sent back to `returnTo` by the
 * server. Every other answer comes back with the values to show, which the fields start again from: a refused
 * item with its error codes or the place the address is already stored, focused as an alert; a title read
 * from the page, or the news that it could not be read, with the focus on the title field.
 */
export function ManualForm({ locale, returnTo, packs, initial }: ManualFormProps) {
  const t = useTranslations("Add");
  const [state, formAction, pending] = useActionState<AddLinkState | null, FormData>(addLink, null);
  // Which button sent the form, so only that one says it is working.
  const [intent, setIntent] = useState<"add" | "title">("add");
  // Each answer of the server remounts the fields, so their values start from what it sent back.
  const [seen, setSeen] = useState(state);
  const [round, setRound] = useState(0);
  if (state !== seen) {
    setSeen(state);
    setRound(round + 1);
  }

  const alertRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state?.status === "title" || state?.status === "title_failed") {
      document.getElementById("add-title")?.focus();
    } else if (state) {
      alertRef.current?.focus();
    }
  }, [state]);

  const values = state?.values ?? initial;
  const errors: ManualErrors = state?.status === "invalid" ? state.errors : {};
  const message = (field: ManualField, code: ManualErrorCode) => {
    const { key, values: limits } = manualErrorMessage(field, code);
    return t(key, limits);
  };
  const errorList = MANUAL_FIELDS.flatMap((field) => {
    const code = errors[field];
    return code ? [{ field, text: message(field, code) }] : [];
  });

  let alert: ReactNode = null;
  if (errorList.length > 0) {
    alert = (
      <>
        <p className="m-0 font-bold text-error">{t("errorSummary", { count: errorList.length })}</p>
        <ul className="mt-1.5 mb-0 pl-5">
          {errorList.map(({ field, text }) => (
            <li key={field}>
              <a href={`#${controlId(field)}`} className="text-error underline">
                {text}
              </a>
            </li>
          ))}
        </ul>
      </>
    );
  } else if (state?.status === "duplicate") {
    alert = (
      <>
        <p className="m-0 font-bold text-error">{t(`duplicate.${state.state}`)}</p>
        <p className="mt-1.5 mb-0">
          <Link href={itemPath(locale, state.itemId, returnTo)} className="text-error underline">
            {t("openItem")}
          </Link>
        </p>
      </>
    );
  }

  return (
    <form action={formAction} noValidate className="flex flex-col gap-7">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="returnTo" value={returnTo} />
      {/* Enter in a field presses the form's first submit button: this one adds the item, not the title button. */}
      <button
        type="submit"
        tabIndex={-1}
        aria-hidden="true"
        disabled={pending}
        onClick={() => setIntent("add")}
        className="sr-only"
      />

      {alert ? (
        <div ref={alertRef} tabIndex={-1} role="alert" className="border-l-4 border-error bg-surface px-4 py-3">
          {alert}
        </div>
      ) : null}

      <ManualFields
        key={round}
        values={values}
        errors={errors}
        packs={packs}
        message={message}
        titleNote={state?.status === "title" ? "titleRead" : state?.status === "title_failed" ? "titleFailed" : null}
        reading={pending && intent === "title"}
        disabled={pending}
        onReadTitle={() => setIntent("title")}
      />

      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-6">
        <button
          type="submit"
          disabled={pending}
          onClick={() => setIntent("add")}
          className={`${buttonPrimary} disabled:cursor-wait`}
        >
          {pending && intent === "add" ? t("adding") : t("submit")}
        </button>
        <Link href={returnTo} className="inline-flex min-h-11 items-center px-2 font-bold">
          {t("cancel")}
        </Link>
      </div>
    </form>
  );
}

type FieldsProps = {
  values: ManualFormValues;
  errors: ManualErrors;
  packs: PackOption[];
  message: (field: ManualField, code: ManualErrorCode) => string;
  /** What reading the title gave, said under the title field. */
  titleNote: "titleRead" | "titleFailed" | null;
  reading: boolean;
  disabled: boolean;
  onReadTitle: () => void;
};

function ManualFields({ values, errors, packs, message, titleNote, reading, disabled, onReadTitle }: FieldsProps) {
  const t = useTranslations("Add");
  // The axes offered follow the pack chosen.
  const [packId, setPackId] = useState(values.pack);
  const axes = packs.find((pack) => pack.id === packId)?.axes ?? [];
  const invalid = (field: ManualField) => (errors[field] ? true : undefined);
  const error = (field: ManualField) => {
    const code = errors[field];
    return code ? (
      <p id={`add-${field}-error`} className="m-0 text-sm font-bold text-error">
        <span className="sr-only">{t("errorPrefix")} </span>
        {message(field, code)}
      </p>
    ) : null;
  };

  return (
    <>
      <div className={block}>
        <label htmlFor="add-url" className={label}>
          {t("url")}
        </label>
        <p id="add-url-hint" className={hint}>
          {t("urlHint")}
        </p>
        {error("url")}
        <input
          type="url"
          id="add-url"
          name="url"
          defaultValue={values.url}
          inputMode="url"
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={invalid("url")}
          aria-describedby={describedBy("url", errors)}
          className={textInput}
        />
      </div>

      <div className={block}>
        <label htmlFor="add-title" className={label}>
          {t("titleField")}
        </label>
        <p id="add-title-hint" className={hint}>
          {t("titleHint", { max: TITLE_MAX_LENGTH })}
        </p>
        {error("title")}
        <div className="flex gap-2 max-sm:flex-col">
          <input
            type="text"
            id="add-title"
            name="title"
            defaultValue={values.title}
            aria-invalid={invalid("title")}
            aria-describedby={describedBy("title", errors, titleNote ? ["add-title-note"] : [])}
            className={`${textInput} min-w-0 flex-1`}
          />
          <button
            type="submit"
            name="intent"
            value="title"
            formNoValidate
            disabled={disabled}
            onClick={onReadTitle}
            className={`${button} shrink-0 disabled:cursor-wait`}
          >
            {reading ? t("readingTitle") : t("readTitle")}
          </button>
        </div>
        {titleNote ? (
          <p
            id="add-title-note"
            data-failed={titleNote === "titleFailed" ? "true" : undefined}
            className="m-0 text-sm text-muted data-failed:font-bold data-failed:text-ink"
          >
            {t(titleNote)}
          </p>
        ) : null}
      </div>

      <div className={block}>
        <label htmlFor="add-sourceLabel" className={label}>
          {t("sourceLabel")}
        </label>
        <p id="add-sourceLabel-hint" className={hint}>
          {t("sourceLabelHint", { max: SOURCE_LABEL_MAX_LENGTH })}
        </p>
        {error("sourceLabel")}
        <input
          type="text"
          id="add-sourceLabel"
          name="sourceLabel"
          defaultValue={values.sourceLabel}
          aria-invalid={invalid("sourceLabel")}
          aria-describedby={describedBy("sourceLabel", errors)}
          className={textInput}
        />
      </div>

      <fieldset
        role="radiogroup"
        className={block}
        aria-invalid={invalid("lang")}
        aria-describedby={describedBy("lang", errors)}
      >
        <legend className={`${label} mb-1.5 p-0`}>{t("lang")}</legend>
        <p id="add-lang-hint" className={hint}>
          {t("langHint")}
        </p>
        {error("lang")}
        <div className="flex flex-wrap gap-x-6">
          {LANG_CHOICES.map((value) => (
            <label key={value} className={choice}>
              <input
                type="radio"
                id={`add-lang-${value}`}
                name="lang"
                value={value}
                defaultChecked={values.lang === value}
                className={mark}
              />
              {t(`langs.${value}`)}
            </label>
          ))}
        </div>
      </fieldset>

      <div className={block}>
        <label htmlFor="add-pack" className={label}>
          {t("pack")}
        </label>
        <p id="add-pack-hint" className={hint}>
          {t("packHint")}
        </p>
        {error("pack")}
        <select
          id="add-pack"
          name="pack"
          defaultValue={values.pack}
          onChange={(event) => setPackId(event.currentTarget.value)}
          aria-invalid={invalid("pack")}
          aria-describedby={describedBy("pack", errors)}
          className={textInput}
        >
          {packs.map((pack) => (
            <option key={pack.id} value={pack.id}>
              {pack.name}
            </option>
          ))}
        </select>
      </div>

      <div className={block}>
        <label htmlFor="add-axis" className={label}>
          {t("axis")} <span className="font-normal text-muted">{t("optional")}</span>
        </label>
        <p id="add-axis-hint" className={hint}>
          {t("axisHint")}
        </p>
        {error("axis")}
        {/* A new pack has other axes: the choice starts again from none. */}
        <select
          key={packId}
          id="add-axis"
          name="axis"
          defaultValue={packId === values.pack ? values.axis : ""}
          aria-invalid={invalid("axis")}
          aria-describedby={describedBy("axis", errors)}
          className={textInput}
        >
          <option value="">{t("axisAuto")}</option>
          {axes.map((axis) => (
            <option key={axis.id} value={axis.id}>
              {axis.name}
            </option>
          ))}
        </select>
      </div>
    </>
  );
}
