import { getSessionCookie } from "better-auth/cookies";
import createMiddleware from "next-intl/middleware";
import { type NextRequest, NextResponse } from "next/server";
import { privateRedirect } from "./auth/gate";
import { routing } from "./i18n/routing";
import { strictTransportSecurity } from "./security/headers";

const handleI18nRouting = createMiddleware(routing);

export default function proxy(request: NextRequest) {
  const login = privateRedirect(request.nextUrl.pathname, getSessionCookie(request) !== null, request.method);
  const response = login ? NextResponse.redirect(new URL(login, request.url)) : handleI18nRouting(request);
  // The other security headers come from next.config.ts; this one depends on the address the server runs with.
  const hsts = strictTransportSecurity();
  if (hsts) {
    response.headers.set("Strict-Transport-Security", hsts);
  }
  return response;
}

export const config = {
  // Everything except API routes, Next.js internals and files with an extension.
  matcher: "/((?!api|trpc|_next|_vercel|.*\\..*).*)",
};
