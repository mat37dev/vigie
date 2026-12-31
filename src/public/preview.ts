import { localized } from "@/inbox/format";
import type { PackConfig } from "@/packs/schema";
import { packQuestion } from "./params";

/*
 * The preview image of a shared link: what it says, and where it is. The home page, the news page of a pack, each
 * article and each digest have one; `preview-image.tsx` draws it.
 */

/** The size of a large card, in pixels. */
export const PREVIEW_SIZE = { width: 1200, height: 630 };

/** All an image says. An article or a digest has a pack and a kind above its title; the others have a text under it. */
export type PreviewTexts = { name?: string; label?: string; title: string; text?: string };

/** The texts of the home page: what the site is, and how it works. `t` reads the `Home` messages. */
export function homePreview(t: (key: "previewTitle" | "lede") => string): PreviewTexts {
  return { title: t("previewTitle"), text: t("lede") };
}

/** The texts of a pack: its name, and what its pages put at their top. */
export function packPreview(config: PackConfig, locale: string): PreviewTexts {
  return { title: localized(config.name, locale), text: packQuestion(config, locale) };
}

/** The texts of an article or a digest. `label` says which of the two it is. */
export function publicationPreview(
  publication: { title: string; pack: { config: PackConfig } },
  label: string,
  locale: string,
): PreviewTexts {
  return { name: localized(publication.pack.config.name, locale), label, title: publication.title };
}

/** The alternative text of an image: what it says, in the order it is read. */
export function previewAlt({ name, label, title, text }: PreviewTexts): string {
  return ["Vigie", name, label, title, text]
    .filter((part) => part !== undefined)
    .join(" · ")
    .replace(/\s+/g, " ");
}

/**
 * Path of the preview image of a page, from the path of the page without its query. It ends in a file extension,
 * like the feeds, so the proxy leaves it alone: a robot gets the image itself, with no redirect and no cookie. It is
 * not an `opengraph-image` file, which Next.js would also announce on the pages under it, such as the sign-in page.
 */
export function publicPreviewPath(pagePath: string): string {
  return `${pagePath}/preview.png`;
}
