import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { requireUser } from "@/auth/session";
import { NavLink } from "@/components/nav-link";
import { SiteHeader } from "@/components/site-header";
import { signOut } from "./actions";

type Props = {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
};

// Every page below needs a session. The check reads the request's cookies, so it is request-time work and
// sits behind a Suspense boundary: nothing private is part of the static shell.
async function Shell({ locale, children }: { locale: string; children: React.ReactNode }) {
  await requireUser(locale);
  const t = await getTranslations({ locale, namespace: "App" });
  const header = await getTranslations({ locale, namespace: "Header" });

  return (
    <>
      <SiteHeader locale={locale} homeLabel={header("home")}>
        <nav className="app-nav" aria-label={t("navigation")}>
          <NavLink href={`/${locale}/app/inbox`}>{t("inbox")}</NavLink>
          <NavLink href={`/${locale}/app/sources`}>{t("sources")}</NavLink>
        </nav>
        <form action={signOut} className="app-signout">
          <input type="hidden" name="locale" value={locale} />
          <button type="submit" className="link-button">
            {t("signOut")}
          </button>
        </form>
      </SiteHeader>
      {children}
    </>
  );
}

export default async function AppLayout({ children, params }: Props) {
  const { locale } = await params;

  return (
    <Suspense fallback={null}>
      <Shell locale={locale}>{children}</Shell>
    </Suspense>
  );
}
