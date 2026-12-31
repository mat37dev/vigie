import type { MetadataRoute } from "next";
import { LOCALES } from "@/i18n/config";

/**
 * The robots rules: crawlers read the public pages and leave the member area, the sign-in page and the API alone.
 * The private sections are named locale by locale rather than with a wildcard, which spans slashes: one
 * before `/app` would also match `/fr/packs/salesforce/articles/app-builder-tips`.
 */
export function robotsRules(origin: string): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [...LOCALES.flatMap((locale) => [`/${locale}/app`, `/${locale}/login`]), "/api"],
    },
    sitemap: `${origin}/sitemap.xml`,
  };
}
