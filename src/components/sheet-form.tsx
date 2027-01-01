"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { keep, returnToInbox, updateSheet } from "@/app/[locale]/app/inbox/actions";
import type { Conflict } from "@/drafts/conflict";
import { draftKey } from "@/drafts/keeper";
import { plainText } from "@/drafts/version";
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
import { type SheetFormValues, sheetErrorMessage, sheetFormFromData } from "@/sheets/form";
import { DraftOffer } from "./draft-offer";
import { type ConflictField, SaveConflict } from "./save-conflict";
import { SaveStatus } from "./save-status";
import { button, buttonPrimary, textInput } from "./ui";
import { useFormDraft } from "./use-form-draft";
import { useReady } from "./use-ready";

export type SheetFormProps = {
  /** The signed-in member: a local draft is theirs alone. */
  memberId: string;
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

/** What the server answers when it does not lead away. */
type Answer = {
  status: "done" | "invalid" | "closed" | "forbidden" | "conflict";
  errors?: Errors;
  conflict?: Conflict<SheetFormValues>;
  values: SheetFormValues;
};

/** The form that puts the item back, outside the sheet's own form. */
const RETURN_FORM = "sheet-return";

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
 * The qualification sheet of an item. It posts to `keep` or `updateSheet`; a saved sheet is sent back to `returnTo`
 * by the server. A refused sheet comes back with its error codes, and the fields stay as they are; the focus moves to
 * the list of errors. What is typed is kept as a local draft until it is saved, and Ctrl+S presses the main button.
 */
export function SheetForm({ memberId, mode, locale, itemId, returnTo, axes, initial }: SheetFormProps) {
  const t = useTranslations("Sheet");
  const draft = useFormDraft<SheetFormValues, Answer>({
    action: async (_previous, formData) => {
      const result = await (mode === "keep" ? keep : updateSheet)(null, formData);
      return {
        // "Unchanged" means that nothing was written, because the item is not in the expected state any more: what
        // was typed is not saved, so its draft must stay.
        status: result.status === "unchanged" ? "closed" : result.status,
        errors: "errors" in result ? result.errors : undefined,
        conflict: "conflict" in result ? result.conflict : undefined,
        values: sheetFormFromData(formData),
      };
    },
    storageKey: draftKey(memberId, "sheet", itemId),
    saved: initial,
    savedLeadsTo: returnTo,
    read: sheetFormFromData,
  });
  const { formRef, onSubmit, state, pending, canSubmit, byShortcut, start, conflict } = draft;

  const alertRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state && state.status !== "done") {
      alertRef.current?.focus();
    }
  }, [state, conflict?.step]);

  const errors: Errors = state && "errors" in state && state.errors ? state.errors : {};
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
      : state?.status === "closed"
        ? t("unchanged")
        : state && state.status !== "done" && !conflict
          ? t("failed")
          : null;

  /** The sheet in words, for the version of another member. */
  const inWords = (values: SheetFormValues): ConflictField[] => {
    const lang = values.summaryLang === "fr" ? "fr" : "en";
    const impact = IMPACT_CHOICES.find((value) => value === values.impact);
    return [
      { name: "summary", label: t("summary"), text: plainText(values.summary), lang },
      { name: "summaryLang", label: t("summaryLang"), text: t(`langs.${lang}`) },
      {
        name: "criteria",
        label: t("reliability"),
        text: CRITERIA.filter((criterion) => values[criterion])
          .map((criterion) => t(`criteria.${criterion}.label`))
          .join("\n"),
      },
      { name: "impact", label: t("impact"), text: impact ? t(`impacts.${impact}`) : "" },
      { name: "impactNote", label: t("impactNote"), text: plainText(values.impactNote), lang },
      { name: "axis", label: t("axis"), text: axes.find(({ id }) => id === values.axis)?.name ?? values.axis },
      { name: "tags", label: t("tags"), text: plainText(values.tags) },
      { name: "links", label: t("links"), text: plainText(values.links) },
    ];
  };

  const submitName = t(mode === "keep" ? "submitKeep" : "submitEdit");

  return (
    <>
      <form ref={formRef} onSubmit={onSubmit} noValidate className="flex flex-col gap-7">
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="item" value={itemId} />
        <input type="hidden" name="returnTo" value={returnTo} />

        <DraftOffer {...draft} />

        {conflict && state && "values" in state ? (
          <SaveConflict {...draft} conflict={conflict} mine={inWords(state.values)} theirs={inWords(conflict.saved)} noticeRef={alertRef} />
        ) : null}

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

        <SheetFields key={start.round} values={start.values} errors={errors} axes={axes} message={message} />

        <div className="flex flex-wrap items-center gap-3 border-t border-line pt-6">
          <button type="submit" name="intent" value="save" disabled={!canSubmit} className={`${buttonPrimary} disabled:cursor-wait disabled:opacity-60`}>
            {pending ? t("saving") : submitName}
          </button>
          {mode === "edit" ? (
            <button type="submit" form={RETURN_FORM} disabled={!canSubmit} className={`${button} disabled:cursor-wait disabled:opacity-60`}>
              {t("returnToInbox")}
            </button>
          ) : null}
          <Link href={returnTo} className="inline-flex min-h-11 items-center px-2 font-bold">
            {t("cancel")}
          </Link>
          <p className="m-0 w-full text-sm text-muted">{t("saveHint", { button: submitName })}</p>
        </div>
        <SaveStatus text={byShortcut && pending ? t("saving") : null} />
      </form>
      {mode === "edit" ? (
        // It does not save the sheet, so it asks first when something is typed.
        <form id={RETURN_FORM} action={returnToInbox} data-leaves hidden>
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="item" value={itemId} />
          <input type="hidden" name="returnTo" value={returnTo} />
        </form>
      ) : null}
    </>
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
  // What is typed before the page is ready would not be counted, and could vanish.
  const readOnly = !useReady();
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
          readOnly={readOnly}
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
          readOnly={readOnly}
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
          readOnly={readOnly}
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
          readOnly={readOnly}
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
