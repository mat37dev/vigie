import { hasLocale } from "next-intl";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { routing } from "@/i18n/routing";
import { type Auth, getAuth } from "./auth";

export type SessionUser = { id: string; email: string; name: string; handle: string };

/** The signed-in user for these request headers, or null without a valid session. */
export async function getSessionUser(
  requestHeaders: Headers,
  auth: Auth = getAuth(),
): Promise<SessionUser | null> {
  const session = await auth.api.getSession({ headers: requestHeaders });
  if (!session) {
    return null;
  }
  const { id, email, name, handle } = session.user;
  return { id, email, name, handle };
}

/** Login page path for a locale; an unknown value falls back to the default locale. */
export function loginPath(locale: string): string {
  return `/${hasLocale(routing.locales, locale) ? locale : routing.defaultLocale}/login`;
}

// One lookup per request, however many layouts and pages ask for the user.
const currentUser = cache(async () => getSessionUser(await headers()));

/** The signed-in user of the current request; redirects to the login page otherwise. */
export async function requireUser(locale: string): Promise<SessionUser> {
  const user = await currentUser();
  if (!user) {
    redirect(loginPath(locale));
  }
  return user;
}
