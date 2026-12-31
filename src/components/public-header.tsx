import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { Suspense } from "react";
import { localized } from "@/inbox/format";
import { publicPackPath } from "@/public/params";
import { requestPublicPacks } from "@/public/request";
import { type PublicHeaderCurrent, PublicHeaderFrame } from "./public-header-frame";
import { navLink } from "./ui";

/**
 * The header of the pages readable without an account: the home page, a link per pack followed, the shared
 * method page, and the way in for members. Only the pack links wait for the visit, behind their own Suspense
 * boundary: the rest stays in the static shell of the page, which says which link is the current one.
 */
export async function PublicHeader({ locale, current }: { locale: string; current?: PublicHeaderCurrent }) {
  const t = await getTranslations({ locale, namespace: "Public" });
  const header = await getTranslations({ locale, namespace: "Header" });

  return (
    <PublicHeaderFrame
      locale={locale}
      current={current}
      labels={{
        wordmark: header("home"),
        navigation: t("navigation"),
        home: t("home"),
        method: t("method"),
        memberArea: t("memberArea"),
      }}
    >
      <Suspense fallback={null}>
        <PackLinks locale={locale} />
      </Suspense>
    </PublicHeaderFrame>
  );
}

/** One link per pack still followed. */
async function PackLinks({ locale }: { locale: string }) {
  const packs = await requestPublicPacks();
  return packs.map((pack) => (
    <Link key={pack.id} href={publicPackPath(locale, pack.id)} data-pack-link={pack.id} className={navLink}>
      {localized(pack.config.name, locale)}
    </Link>
  ));
}
