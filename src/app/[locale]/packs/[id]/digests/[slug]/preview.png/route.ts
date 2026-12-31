import { getTranslations } from "next-intl/server";
import { publicationPreview } from "@/public/preview";
import { previewResponse } from "@/public/preview-response";
import { requestDigest } from "@/public/request";

/** The preview image of a published digest, in the language of the address; a draft has none. */
export async function GET(_request: Request, { params }: { params: Promise<{ locale: string; id: string; slug: string }> }) {
  const { locale, id, slug } = await params;
  return previewResponse(locale, async () => {
    const digest = await requestDigest(id, slug);
    if (!digest) {
      return null;
    }
    const t = await getTranslations({ locale, namespace: "PublicFeed" });
    return publicationPreview(digest, t("digest"), locale);
  });
}
