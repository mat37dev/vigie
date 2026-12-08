import { hasLocale } from "next-intl";
import { routing } from "@/i18n/routing";
import { parseLocale } from "@/inbox/params";

function decode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * Where to send a request before any page renders: the login page of the same locale when the path is
 * under `/<locale>/app` and carries no session cookie, otherwise null. This is an optimistic check on the
 * cookie's presence only; the page's own session lookup stays the authoritative one.
 */
export function privateRedirect(pathname: string, hasSessionCookie: boolean): string | null {
  const [, locale, section] = pathname.split("/").map(decode);
  if (hasSessionCookie || section !== "app" || !locale || !hasLocale(routing.locales, locale)) {
    return null;
  }
  return `/${locale}/login`;
}

/** Where to go after a sign-out attempt: the login page once the session is gone, the inbox with a flag if not. */
export function signOutTarget(locale: unknown, signedOut: boolean): string {
  const safe = parseLocale(locale);
  return signedOut ? `/${safe}/login` : `/${safe}/app/inbox?signout=failed`;
}
