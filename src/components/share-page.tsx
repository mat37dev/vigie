import { getTranslations } from "next-intl/server";
import { publicAddress } from "@/public/metadata";
import { ShareButton } from "./share-button";

type Props = {
  locale: string;
  /** The path of the page, the one its canonical address is made from. */
  path: string;
  title: string;
};

/**
 * The share button of a public page, with its canonical address rather than the one in the address bar, which may hold
 * parameters. To render after the page has waited for its request: a build may not know the address of the site.
 */
export async function SharePage({ locale, path, title }: Props) {
  const t = await getTranslations({ locale, namespace: "Share" });

  return (
    <ShareButton
      title={title}
      url={publicAddress(path)}
      texts={{ share: t("share"), copied: t("copied"), refused: t("refused") }}
    />
  );
}
