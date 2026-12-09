/** Longest `returnTo` accepted; an inbox address is far shorter, even with a search percent-encoded in it. */
const RETURN_TO_MAX_LENGTH = 1024;

/** Any origin works here: it only serves to check that a path stays on the site. */
const PROBE_ORIGIN = "https://vigie.invalid";

/** The inbox of a locale, where the sheet page goes back to when it has no valid `returnTo`. */
function inbox(locale: string): string {
  return `/${locale}/app/inbox`;
}

/**
 * Where to go back to after the sheet page: `value` when it is a path of the private area of the same locale
 * (`/<locale>/app/...`), else the inbox. The value comes from the query string or a form, so anything that
 * could leave the site or the private area is refused: a scheme, `//`, a backslash, a dot segment, a space or
 * a control character. The locale must already be a known one.
 */
export function safeReturnTo(value: unknown, locale: string): string {
  const fallback = inbox(locale);
  if (typeof value !== "string" || value.length > RETURN_TO_MAX_LENGTH || !value.startsWith(`/${locale}/app/`)) {
    return fallback;
  }
  // `:` would start a scheme and `\` is read as `/` by browsers; an inbox address never holds either,
  // since its query string is percent-encoded.
  if (/\/\/|\\|:|\s|\p{Cc}/u.test(value) || /(^|\/)(\.|%2e){1,2}(\/|$|\?|#)/i.test(value)) {
    return fallback;
  }
  // A last check with the URL parser, as the browser will read the address.
  const parsed = new URL(value, PROBE_ORIGIN);
  if (parsed.origin !== PROBE_ORIGIN || !parsed.pathname.startsWith(`/${locale}/app/`)) {
    return fallback;
  }
  return value;
}

/** The sheet page of an item; `returnTo` is carried along unless it is the plain inbox. */
export function sheetPath(locale: string, itemId: number, returnTo?: string): string {
  const path = `/${locale}/app/items/${itemId}`;
  const back = safeReturnTo(returnTo, locale);
  return back === inbox(locale) ? path : `${path}?${new URLSearchParams({ returnTo: back })}`;
}
