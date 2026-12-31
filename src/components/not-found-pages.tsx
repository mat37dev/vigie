import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { Suspense } from "react";
import { localized } from "@/inbox/format";
import { publicHomePath, publicPackPath } from "@/public/params";
import { requestPublicPacks } from "@/public/request";
import { todayPath } from "@/today/paths";
import { Notice } from "./notice";
import { PublicHeader } from "./public-header";
import { button, buttonPrimary } from "./ui";

/*
 * Next.js renders the `not-found.tsx` of a segment along with every page under it. So these pages, which list the
 * packs, are set where the pages already read them, and there is none at the root of the site: the sign-in page
 * would read the database for nothing.
 */

/** What Next.js takes the metadata from, once a page has none because it threw `notFound`. */
export async function notFoundMetadata(): Promise<Metadata> {
  const t = await getTranslations({ locale: await getLocale(), namespace: "NotFound" });
  return { title: t("metaTitle") };
}

/** The page of a public address that leads nowhere. */
export async function PublicNotFound() {
  const locale = await getLocale();
  const t = await getTranslations({ locale, namespace: "NotFound" });

  return (
    <>
      <PublicHeader locale={locale} />
      <Notice title={t("title")} text={t("text")}>
        <Link href={publicHomePath(locale)} className={buttonPrimary}>
          {t("home")}
        </Link>
        <Suspense fallback={null}>
          <PackButtons locale={locale} />
        </Suspense>
      </Notice>
    </>
  );
}

/** One way out per pack still followed. */
async function PackButtons({ locale }: { locale: string }) {
  const packs = await requestPublicPacks();
  return packs.map((pack) => (
    <Link key={pack.id} href={publicPackPath(locale, pack.id)} className={button}>
      {localized(pack.config.name, locale)}
    </Link>
  ));
}

/** The page of an address of the member area that leads nowhere, under the header of the area. */
export async function MemberNotFound() {
  const locale = await getLocale();
  const t = await getTranslations({ locale, namespace: "NotFound" });

  return (
    <Notice title={t("title")} text={t("memberText")}>
      <Link href={todayPath(locale)} className={buttonPrimary}>
        {t("today")}
      </Link>
      <Link href={`/${locale}/app/inbox`} className={button}>
        {t("inbox")}
      </Link>
    </Notice>
  );
}
