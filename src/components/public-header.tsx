import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { getDb } from "@/db/client";
import { localized } from "@/inbox/format";
import { publicHomePath, publicPackPath, publicSiteMethodPath } from "@/public/params";
import { listPublicPacks } from "@/public/queries";
import { SiteHeader } from "./site-header";
import { navLink } from "./ui";

/** The page a public header marks as current. A pack page marks no link: its own tab bar names the pack. */
export type PublicHeaderCurrent = "home" | "method" | "packs";

/**
 * The header of the pages readable without an account: the home page, a link per pack followed, the shared
 * method page, and the way in for members. Only the pack links read the database, behind their own Suspense
 * boundary: the rest stays in the static shell of the page, which says which link is the current one.
 */
export async function PublicHeader({ locale, current }: { locale: string; current?: PublicHeaderCurrent }) {
  const t = await getTranslations({ locale, namespace: "Public" });
  const header = await getTranslations({ locale, namespace: "Header" });

  return (
    <SiteHeader locale={locale} homeLabel={header("home")}>
      <nav className="flex flex-wrap gap-x-6" aria-label={t("navigation")}>
        <Link href={publicHomePath(locale)} aria-current={current === "home" ? "page" : undefined} className={navLink}>
          {t("home")}
        </Link>
        <Suspense fallback={null}>
          <PackLinks locale={locale} />
        </Suspense>
        <Link
          href={publicSiteMethodPath(locale)}
          aria-current={current === "method" ? "page" : undefined}
          className={navLink}
        >
          {t("method")}
        </Link>
      </nav>
      <p className="m-0 ml-auto flex items-center">
        <Link
          href={`/${locale}/login`}
          className="inline-flex min-h-11 items-center text-[0.9375rem] text-muted underline underline-offset-[0.15em] hover:text-ink"
        >
          {t("memberArea")}
        </Link>
      </p>
    </SiteHeader>
  );
}

/** One link per pack still followed, read from the database at request time. */
async function PackLinks({ locale }: { locale: string }) {
  await connection();
  const packs = await listPublicPacks(getDb());
  return packs.map((pack) => (
    <Link key={pack.id} href={publicPackPath(locale, pack.id)} data-pack-link={pack.id} className={navLink}>
      {localized(pack.config.name, locale)}
    </Link>
  ));
}
