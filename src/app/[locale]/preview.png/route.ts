import { getTranslations } from "next-intl/server";
import { homePreview } from "@/public/preview";
import { previewResponse } from "@/public/preview-response";

/** The preview image of the home page, in the language of the address. */
export async function GET(_request: Request, { params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  return previewResponse(locale, async () => homePreview(await getTranslations({ locale, namespace: "Home" })));
}
