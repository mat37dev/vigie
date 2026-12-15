import { hasLocale } from "next-intl";
import { routing } from "@/i18n/routing";
import { parseLocale } from "@/inbox/params";
import { todayPath } from "@/today/paths";

const NAVIGATION_METHODS = new Set(["GET", "HEAD"]);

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
export function privateRedirect(pathname: string, hasSessionCookie: boolean, method: string): string | null {
  const [, locale, section] = pathname.split("/").map(decode);
  // Only page loads are redirected. A redirect keeps the method, so a form action posted by a stale tab
  // would be re-posted to the login page; it reaches its own session check instead, which redirects with 303.
  if (!NAVIGATION_METHODS.has(method.toUpperCase()) || hasSessionCookie || section !== "app" || !locale || !hasLocale(routing.locales, locale)) {
    return null;
  }
  return `/${locale}/login`;
}

/** Where to go after a sign-out attempt: the login page once the session is gone, the "Today" page with a flag if not. */
export function signOutTarget(locale: unknown, signedOut: boolean): string {
  const safe = parseLocale(locale);
  return signedOut ? `/${safe}/login` : `${todayPath(safe)}?signout=failed`;
}
