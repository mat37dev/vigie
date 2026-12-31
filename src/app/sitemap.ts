import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { getDb } from "@/db/client";
import { siteOrigin } from "@/public/metadata";
import { listSitemapEntries } from "@/public/sitemap";

/** `/sitemap.xml`, read at request time: a page is listed as soon as it is public, and the build needs no database. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await connection();
  return listSitemapEntries(getDb(), siteOrigin());
}
