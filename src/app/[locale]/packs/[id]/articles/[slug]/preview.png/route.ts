import { getTranslations } from "next-intl/server";
import { publicationPreview } from "@/public/preview";
import { previewResponse } from "@/public/preview-response";
import { requestArticle } from "@/public/request";

/** The preview image of a published article, in the language of the address; a draft has none. */
export async function GET(_request: Request, { params }: { params: Promise<{ locale: string; id: string; slug: string }> }) {
  const { locale, id, slug } = await params;
  return previewResponse(locale, async () => {
    const article = await requestArticle(id, slug);
    if (!article) {
      return null;
    }
    const t = await getTranslations({ locale, namespace: "PublicFeed" });
    return publicationPreview(article, t("article"), locale);
  });
}
