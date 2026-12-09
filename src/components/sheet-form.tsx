"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import { type ReactNode, useActionState, useEffect, useRef, useState } from "react";
import { keep, returnToInbox, type SheetActionState, updateSheet } from "@/app/[locale]/app/inbox/actions";
import {
  CRITERIA,
  IMPACT_CHOICES,
  SUMMARY_LANG_CHOICES,
  SUMMARY_MAX_LENGTH,
  SUMMARY_MAX_LINES,
  IMPACT_NOTE_MAX_LENGTH,
  MAX_LINKS,
  MAX_TAGS,
  type SheetErrorCode,
  sheetScore,
  TEXT_FIELDS,
  type TextField,
} from "@/sheets/fields";
import { type SheetFormValues, sheetErrorMessage } from "@/sheets/form";
import { button, buttonPrimary, textInput } from "./ui";

export type SheetFormProps = {
  /** `keep` for a new item, `edit` for a retained one. */
  mode: "keep" | "edit";
  locale: string;
  itemId: number;
  /** Where to go back to, already checked by `safeReturnTo`. */
  returnTo: string;
  /** The axes of the item's pack, with their names in the interface language. */
  axes: { id: string; name: string }[];
  /** The values the form starts from: the item's sheet if it has one, else an empty form. */
  initial: SheetFormValues;
};

type Errors = Partial<Record<TextField, SheetErrorCode>>;

const block = "m-0 flex min-w-0 flex-col gap-1.5 border-0 p-0";
const label = "text-[0.9375rem] font-bold";
const hint = "m-0 text-sm text-muted";
const choice = "inline-flex min-h-11 cursor-pointer items-center gap-2.5";
const mark = "size-5 shrink-0 cursor-pointer accent-ink";

/** Id of the control a field's error points to: the field itself, or the first choice of a radio group. */
function controlId(field: TextField, axes: SheetFormProps["axes"]): string {
  switch (field) {
    case "summaryLang":
      return `sheet-summaryLang-${SUMMARY_LANG_CHOICES[0]}`;
    case "impact":
      return `sheet-impact-${IMPACT_CHOICES[0]}`;
    case "axis":
      return `sheet-axis-${axes[0]?.id ?? ""}`;
    default:
      return `sheet-${field}`;
  }
}

/** The ids describing a field: its hint, then its error when it has one. */
function describedBy(field: TextField, errors: Errors, extra: string[] = []): string {
  return [`sheet-${field}-hint`, ...extra, ...(errors[field] ? [`sheet-${field}-error`] : [])].join(" ");
}

/**
 * The qualification sheet of an item. It posts to `keep` or `updateSheet`; a saved sheet is sent back to
 * `returnTo` by the server. A refused sheet comes back with its error codes and the values typed, which the
 * fields start again from. The score and the character count are rendered from those values and follow
 * what the member ticks and types; the focus moves to the list of errors.
 */
export function SheetForm({ mode, locale, itemId, returnTo, axes, initial }: SheetFormProps) {
  const t = useTranslations("Sheet");
  const [state, formAction, pending] = useActionState<SheetActionState | null, FormData>(
    mode === "keep" ? keep : updateSheet,
    null,
  );
  // Each answer of the server remounts the fields, so their values and counters start from what it sent back.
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

  const values = state?.values ?? initial;
  const errors: Errors = state?.status === "invalid" && "errors" in state ? state.errors : {};
  const message = (field: TextField, code: SheetErrorCode) => {
    const { key, values: limits } = sheetErrorMessage(field, code);
    return t(key, limits);
  };
  const errorList = TEXT_FIELDS.flatMap((field) => {
    const code = errors[field];
    return code ? [{ field, text: message(field, code) }] : [];
  });
  const alert =
    errorList.length > 0
      ? t("errorSummary", { count: errorList.length })
      : state?.status === "unchanged"
        ? t("unchanged")
        : state && state.status !== "done"
          ? t("failed")
          : null;

  return (
    <form action={formAction} noValidate className="flex flex-col gap-7">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="item" value={itemId} />
      <input type="hidden" name="returnTo" value={returnTo} />

      {alert ? (
        <div ref={alertRef} tabIndex={-1} role="alert" className="border-l-4 border-error bg-surface px-4 py-3">
          <p className="m-0 font-bold text-error">{alert}</p>
          {errorList.length > 0 ? (
            <ul className="mt-1.5 mb-0 pl-5">
              {errorList.map(({ field, text }) => (
                <li key={field}>
                  <a href={`#${controlId(field, axes)}`} className="text-error underline">
                    {text}
                  </a>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <SheetFields key={round} values={values} errors={errors} axes={axes} message={message} />

      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-6">
        <button type="submit" disabled={pending} className={`${buttonPrimary} disabled:cursor-wait`}>
          {pending ? t("saving") : t(mode === "keep" ? "submitKeep" : "submitEdit")}
        </button>
        {mode === "edit" ? (
          <button type="submit" formAction={returnToInbox} formNoValidate disabled={pending} className={button}>
            {t("returnToInbox")}
          </button>
        ) : null}
        <Link href={returnTo} className="inline-flex min-h-11 items-center px-2 font-bold">
          {t("cancel")}
        </Link>
      </div>
    </form>
  );
}

type FieldsProps = {
  values: SheetFormValues;
  errors: Errors;
  axes: SheetFormProps["axes"];
  message: (field: TextField, code: SheetErrorCode) => string;
};

function SheetFields({ values, errors, axes, message }: FieldsProps) {
  const t = useTranslations("Sheet");
  const [score, setScore] = useState(() => sheetScore(values));
  const [length, setLength] = useState(values.summary.length);
  const invalid = (field: TextField) => (errors[field] ? true : undefined);
  const error = (field: TextField) => {
    const code = errors[field];
    return code ? (
      <p id={`sheet-${field}-error`} className="m-0 text-sm font-bold text-error">
        <span className="sr-only">{t("errorPrefix")} </span>
        {message(field, code)}
      </p>
    ) : null;
  };
  const radios = (field: TextField, choices: { value: string; name: ReactNode }[]) => (
    <div className="flex flex-wrap gap-x-6">
      {choices.map(({ value, name }) => (
        <label key={value} className={choice}>
          <input
            type="radio"
            id={`sheet-${field}-${value}`}
            name={field}
            value={value}
            defaultChecked={values[field] === value}
            className={mark}
          />
          {name}
        </label>
      ))}
    </div>
  );

  return (
    <>
      <div className={block}>
        <label htmlFor="sheet-summary" className={label}>
          {t("summary")}
        </label>
        <p id="sheet-summary-hint" className={hint}>
          {t("summaryHint", { lines: SUMMARY_MAX_LINES, max: SUMMARY_MAX_LENGTH })}
        </p>
        {error("summary")}
        <textarea
          id="sheet-summary"
          name="summary"
          rows={3}
          defaultValue={values.summary}
          aria-invalid={invalid("summary")}
          aria-describedby={describedBy("summary", errors, ["sheet-summary-count"])}
          onChange={(event) => setLength(event.currentTarget.value.length)}
          className={`${textInput} resize-y`}
        />
        <p
          id="sheet-summary-count"
          data-over={length > SUMMARY_MAX_LENGTH ? "true" : undefined}
          className="m-0 self-end text-sm text-muted tabular-nums data-over:font-bold data-over:text-error"
        >
          {t("summaryCount", { count: length, max: SUMMARY_MAX_LENGTH })}
        </p>
      </div>

      <fieldset
        role="radiogroup"
        className={block}
        aria-invalid={invalid("summaryLang")}
        aria-describedby={describedBy("summaryLang", errors)}
      >
        <legend className={`${label} mb-1.5 p-0`}>{t("summaryLang")}</legend>
        <p id="sheet-summaryLang-hint" className={hint}>
          {t("summaryLangHint")}
        </p>
        {error("summaryLang")}
        {radios(
          "summaryLang",
          SUMMARY_LANG_CHOICES.map((value) => ({ value, name: t(`langs.${value}`) })),
        )}
      </fieldset>

      <fieldset
        className={`${block} relative`}
        aria-describedby="sheet-criteria-hint"
        onChange={(event) => setScore(event.currentTarget.querySelectorAll("input[type=checkbox]:checked").length)}
      >
        <legend className={`${label} mb-1.5 p-0`}>{t("reliability")}</legend>
        <p className="absolute top-0 right-0 m-0 flex items-baseline gap-2">
          <span className="text-sm text-muted">{t("score")}</span>
          <output aria-live="polite" className="font-title text-[1.75rem] leading-none font-bold tabular-nums">
            {t("scoreValue", { score, total: CRITERIA.length })}
          </output>
        </p>
        <p id="sheet-criteria-hint" className={`${hint} pr-28`}>
          {t("reliabilityHint")}
        </p>
        <ul className="m-0 mt-1 list-none border-t border-line p-0">
          {CRITERIA.map((criterion) => (
            <li key={criterion} className="flex gap-3 border-b border-line py-3">
              <input
                type="checkbox"
                id={`sheet-${criterion}`}
                name={criterion}
                defaultChecked={values[criterion]}
                aria-describedby={`sheet-${criterion}-hint`}
                className={`${mark} mt-0.5`}
              />
              <div className="min-w-0">
                <label htmlFor={`sheet-${criterion}`} className="block cursor-pointer font-bold">
                  {t(`criteria.${criterion}.label`)}
                </label>
                <p id={`sheet-${criterion}-hint`} className={hint}>
                  {t(`criteria.${criterion}.hint`)}
                </p>
              </div>
            </li>
          ))}
        </ul>
      </fieldset>

      <fieldset
        role="radiogroup"
        className={block}
        aria-invalid={invalid("impact")}
        aria-describedby={describedBy("impact", errors)}
      >
        <legend className={`${label} mb-1.5 p-0`}>{t("impact")}</legend>
        <p id="sheet-impact-hint" className={hint}>
          {t("impactHint")}
        </p>
        {error("impact")}
        {radios(
          "impact",
          IMPACT_CHOICES.map((value) => ({ value, name: t(`impacts.${value}`) })),
        )}
      </fieldset>

      <div className={block}>
        <label htmlFor="sheet-impactNote" className={label}>
          {t("impactNote")}
        </label>
        <p id="sheet-impactNote-hint" className={hint}>
          {t("impactNoteHint", { max: IMPACT_NOTE_MAX_LENGTH })}
        </p>
        {error("impactNote")}
        <input
          type="text"
          id="sheet-impactNote"
          name="impactNote"
          defaultValue={values.impactNote}
          aria-invalid={invalid("impactNote")}
          aria-describedby={describedBy("impactNote", errors)}
          className={textInput}
        />
      </div>

      <fieldset
        role="radiogroup"
        className={block}
        aria-invalid={invalid("axis")}
        aria-describedby={describedBy("axis", errors)}
      >
        <legend className={`${label} mb-1.5 p-0`}>{t("axis")}</legend>
        <p id="sheet-axis-hint" className={hint}>
          {t("axisHint")}
        </p>
        {error("axis")}
        {radios(
          "axis",
          axes.map((axis) => ({ value: axis.id, name: axis.name })),
        )}
      </fieldset>

      <div className={block}>
        <label htmlFor="sheet-tags" className={label}>
          {t("tags")} <span className="font-normal text-muted">{t("optional")}</span>
        </label>
        <p id="sheet-tags-hint" className={hint}>
          {t("tagsHint", { max: MAX_TAGS })}
        </p>
        {error("tags")}
        <input
          type="text"
          id="sheet-tags"
          name="tags"
          defaultValue={values.tags}
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={invalid("tags")}
          aria-describedby={describedBy("tags", errors)}
          className={textInput}
        />
      </div>

      <div className={block}>
        <label htmlFor="sheet-links" className={label}>
          {t("links")} <span className="font-normal text-muted">{t("optional")}</span>
        </label>
        <p id="sheet-links-hint" className={hint}>
          {t("linksHint", { max: MAX_LINKS })}
        </p>
        {error("links")}
        <textarea
          id="sheet-links"
          name="links"
          rows={3}
          defaultValue={values.links}
          inputMode="url"
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={invalid("links")}
          aria-describedby={describedBy("links", errors)}
          className={`${textInput} resize-y`}
        />
      </div>
    </>
  );
}
