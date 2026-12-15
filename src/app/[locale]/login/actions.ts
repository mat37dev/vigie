"use server";

import { parseSetCookieHeader, toCookieOptions } from "better-auth/cookies";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { todayPath } from "@/today/paths";
import { getAuth } from "@/auth/auth";
import { authRequest } from "@/auth/handler";
import { hasLocale } from "next-intl";
import { routing } from "@/i18n/routing";

/**
 * Signs in through the auth handler, not the server-side API, so that the
 * sign-in rate limit applies. Every failure ends on the same login page state.
 */
export async function signIn(formData: FormData): Promise<void> {
  const locale = String(formData.get("locale") ?? "");
  if (!hasLocale(routing.locales, locale)) {
    redirect(`/${routing.defaultLocale}/login`);
  }

  const requestHeaders = await headers();

  let response: Response;
  try {
    response = await getAuth().handler(
      authRequest(requestHeaders, "/sign-in/email", {
        email: String(formData.get("email") ?? ""),
        password: String(formData.get("password") ?? ""),
      }),
    );
  } catch (error) {
    // The visitor sees the same message whatever went wrong. Only the error type is logged:
    // its message could echo the submitted e-mail address.
    console.error("Sign-in failed:", error instanceof Error ? error.name : "unknown error");
    redirect(`/${locale}/login?error=1`);
  }

  if (!response.ok) {
    redirect(`/${locale}/login?error=1`);
  }

  const cookieStore = await cookies();
  const setCookie = response.headers.get("set-cookie");
  if (setCookie) {
    for (const [name, attributes] of parseSetCookieHeader(setCookie)) {
      cookieStore.set(name, attributes.value, toCookieOptions(attributes));
    }
  }
  redirect(todayPath(locale));
}
