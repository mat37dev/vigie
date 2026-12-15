import { getSessionCookie } from "better-auth/cookies";
import createMiddleware from "next-intl/middleware";
import { type NextRequest, NextResponse } from "next/server";
import { privateRedirect } from "./auth/gate";
import { selectionRedirect } from "./public/params";
import { routing } from "./i18n/routing";
import { strictTransportSecurity } from "./security/headers";

const handleI18nRouting = createMiddleware(routing);

export default function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const login = privateRedirect(pathname, getSessionCookie(request) !== null, request.method);
  // A filtered pack address from before the tabs: the filters belong to the selection now, for good.
  const moved = login ? null : selectionRedirect(pathname, search);
  const response = login
    ? NextResponse.redirect(new URL(login, request.url))
    : moved
      ? NextResponse.redirect(new URL(moved, request.url), 308)
      : handleI18nRouting(request);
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
