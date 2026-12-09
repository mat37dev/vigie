import { getSessionCookie } from "better-auth/cookies";
import createMiddleware from "next-intl/middleware";
import { type NextRequest, NextResponse } from "next/server";
import { privateRedirect } from "./auth/gate";
import { routing } from "./i18n/routing";

const handleI18nRouting = createMiddleware(routing);

export default function proxy(request: NextRequest) {
  const login = privateRedirect(request.nextUrl.pathname, getSessionCookie(request) !== null, request.method);
  if (login) {
    return NextResponse.redirect(new URL(login, request.url));
  }
  return handleI18nRouting(request);
}

export const config = {
  // Everything except API routes, Next.js internals and files with an extension.
  matcher: "/((?!api|trpc|_next|_vercel|.*\\..*).*)",
};
