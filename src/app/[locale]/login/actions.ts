"use server";

import { parseSetCookieHeader, toCookieOptions } from "better-auth/cookies";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "@/auth/auth";
import { hasLocale } from "next-intl";
import { routing } from "@/i18n/routing";

// Request headers the auth handler needs to check the origin and to rate-limit by client.
const FORWARDED_HEADERS = ["origin", "referer", "user-agent", "x-forwarded-for"];

function authUrl(requestHeaders: Headers): URL {
  const proto = requestHeaders.get("x-forwarded-proto")?.split(",")[0]?.trim() || "http";
  const host = requestHeaders.get("host") || "localhost:3000";
  const base = process.env.BETTER_AUTH_URL || `${proto}://${host}`;
  return new URL("/api/auth/sign-in/email", base);
}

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
  const forwarded = new Headers({ "content-type": "application/json" });
  for (const name of FORWARDED_HEADERS) {
    const value = requestHeaders.get(name);
    if (value) {
      forwarded.set(name, value);
    }
  }

  let response: Response;
  try {
    response = await getAuth().handler(
      new Request(authUrl(requestHeaders), {
        method: "POST",
        headers: forwarded,
        body: JSON.stringify({
          email: String(formData.get("email") ?? ""),
          password: String(formData.get("password") ?? ""),
        }),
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
  redirect(`/${locale}/app/inbox`);
}
