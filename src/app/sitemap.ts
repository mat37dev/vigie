import type { MetadataRoute } from "next";
import { siteOrigin } from "@/public/metadata";
import { requestSitemap } from "@/public/request";

/** `/sitemap.xml`, made at request time: a page is listed as soon as it is public, and the build needs no database. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  return requestSitemap(siteOrigin());
}
