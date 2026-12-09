import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { SiteHeader } from "./site-header";
import { navLink } from "./ui";

/**
 * The header of the pages readable without an account: the packs, listed on the home page, and the way in for
 * members. It reads neither the session nor the address, so it stays in the static shell of the page: the
 * page says which link is the current one.
 */
export async function PublicHeader({ locale, current }: { locale: string; current?: "packs" }) {
  const t = await getTranslations({ locale, namespace: "Public" });
  const header = await getTranslations({ locale, namespace: "Header" });

  return (
    <SiteHeader locale={locale} homeLabel={header("home")}>
      <nav className="flex flex-wrap gap-x-6" aria-label={t("navigation")}>
        <Link href={`/${locale}#packs`} aria-current={current === "packs" ? "page" : undefined} className={navLink}>
          {t("packs")}
        </Link>
      </nav>
      <p className="m-0 ml-auto flex items-center">
        <Link
          href={`/${locale}/login`}
          className="inline-flex min-h-11 items-center text-[0.9375rem] text-muted underline underline-offset-[0.15em] hover:text-ink"
        >
          {t("signIn")}
        </Link>
      </p>
    </SiteHeader>
  );
}
