import { packPreview } from "@/public/preview";
import { previewResponse } from "@/public/preview-response";
import { requestPack } from "@/public/request";

/** The preview image of a pack, in the language of the address. */
export async function GET(_request: Request, { params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  return previewResponse(locale, async () => {
    const pack = await requestPack(id);
    return pack && packPreview(pack.config, locale);
  });
}
