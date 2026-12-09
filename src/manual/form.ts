import {
  type ManualErrorCode,
  type ManualField,
  type ManualFormValues,
  SOURCE_LABEL_MAX_LENGTH,
  TITLE_MAX_LENGTH,
  URL_MAX_LENGTH,
} from "./fields";

/*
 * What the form shows: its starting values and the message for each error code. Like `fields.ts`, it imports
 * no value from the server side, so the form can load it in the browser.
 */

/** An empty form on a pack; the language defaults to the interface language. */
export function emptyManualForm(pack: string, lang: string): ManualFormValues {
  return { url: "", title: "", sourceLabel: "", lang, pack, axis: "" };
}

/** A message of the `Add` namespace, with the values its placeholders need. */
export type ManualMessage = { key: string; values?: { max: number } };

/**
 * The messages written for each field, by error code, with the limit they quote. Every code a field can get
 * from `parseManualItem` is listed; any other pair falls back to the generic message of the code.
 */
const FIELD_MESSAGES: { [F in ManualField]: Partial<Record<ManualErrorCode, number | null>> } = {
  url: { required: null, too_long: URL_MAX_LENGTH, unsafe: null },
  title: { required: null, too_long: TITLE_MAX_LENGTH },
  sourceLabel: { required: null, too_long: SOURCE_LABEL_MAX_LENGTH },
  lang: { invalid: null },
  pack: { invalid: null },
  axis: { unknown_axis: null },
};

/** The translated message to show for an error code next to a field. */
export function manualErrorMessage(field: ManualField, code: ManualErrorCode): ManualMessage {
  const limit = FIELD_MESSAGES[field][code];
  if (limit === undefined) {
    return { key: `errors.generic.${code}` };
  }
  return limit === null ? { key: `errors.${field}.${code}` } : { key: `errors.${field}.${code}`, values: { max: limit } };
}
