/*
 * The fields of the form that adds an item by hand, and their limits. Like `src/sheets/fields.ts`, this module
 * imports no value, so the form, which runs in the browser, can use it.
 */

export const URL_MAX_LENGTH = 2048;
/** Same limit as the titles the collector keeps. */
export const TITLE_MAX_LENGTH = 300;
export const SOURCE_LABEL_MAX_LENGTH = 100;

/** The languages an item can be in, in display order. They match the `lang` of the pack sources. */
export const LANG_CHOICES = ["fr", "en"] as const;
export type ManualLang = (typeof LANG_CHOICES)[number];

/** The fields of the form, in form order. The axis is optional. */
export const MANUAL_FIELDS = ["url", "title", "sourceLabel", "lang", "pack", "axis"] as const;
export type ManualField = (typeof MANUAL_FIELDS)[number];

/** Why a field was refused, one code per field, so the form can show it next to the field. */
export const MANUAL_ERROR_CODES = ["required", "too_long", "unsafe", "invalid", "unknown_axis"] as const;
export type ManualErrorCode = (typeof MANUAL_ERROR_CODES)[number];

export type ManualErrors = Partial<Record<ManualField, ManualErrorCode>>;

/** The values of the form's controls, as typed. */
export type ManualFormValues = Record<ManualField, string>;
