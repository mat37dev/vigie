import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { siteOrigin } from "@/public/metadata";
import { robotsRules } from "@/public/robots";

/**
 * `/robots.txt`. Written at request time, since it names the origin: the same build (a container image) can be
 * started with another address.
 */
export default async function robots(): Promise<MetadataRoute.Robots> {
  await connection();
  return robotsRules(siteOrigin());
}
