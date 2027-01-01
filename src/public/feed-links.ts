import { getTranslations } from "next-intl/server";
import { localized } from "@/inbox/format";
import { publicFeedPath } from "./params";
import type { PublicPack } from "./queries";

/**
 * The feeds the head of a pack page announces: the one of the pack, after the one of the axis the page is filtered
 * by, if any. The other axes stay out of the head: a feed reader would list them all for every page.
 */
export async function packFeedLinks(locale: string, pack: PublicPack, axisId?: string): Promise<Array<{ path: string; title: string }>> {
  const t = await getTranslations({ locale, namespace: "PublicFeed" });
  const name = localized(pack.config.name, locale);
  const axis = pack.config.axes.find((candidate) => candidate.id === axisId);
  return [
    ...(axis
      ? [{ path: publicFeedPath(locale, pack.id, axis.id), title: t("axisFeedName", { name, axis: localized(axis.name, locale) }) }]
      : []),
    { path: publicFeedPath(locale, pack.id), title: t("feedName", { name }) },
  ];
}
