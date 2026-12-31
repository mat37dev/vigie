import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";
import { DEFAULT_LOCALE, LOCALES } from "./src/i18n/config";
import { securityHeaders } from "./src/security/headers";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const nextConfig: NextConfig = {
  cacheComponents: true,
  // Off: with it, every request to a private page rendered the page twice, and a prefetch rendered it twice more.
  partialPrefetching: false,
  // Do not generate tooling instruction files in the repository.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
  },
  // An address outside of the languages that `src/proxy.ts` does not redirect, because it looks like a file, and that
  // no file or route answers: one not-found page for all, or each address would get, and store, its own.
  async rewrites() {
    return {
      beforeFiles: [],
      afterFiles: [
        {
          source: `/:path((?!(?:${LOCALES.join("|")}|api|_next|_vercel)(?:/|$)).+)`,
          destination: `/${DEFAULT_LOCALE}/not-found`,
        },
      ],
      fallback: [],
    };
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders({ development: process.env.NODE_ENV === "development" }) }];
  },
};

export default withNextIntl(nextConfig);
