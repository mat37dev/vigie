import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { Suspense } from "react";
import { requireUser } from "@/auth/session";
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

  return (
    <>
      <header className="app-header">
        <nav className="app-nav" aria-label={t("navigation")}>
          <Link href={`/${locale}/app/inbox`}>{t("inbox")}</Link>
          <Link href={`/${locale}/app/sources`}>{t("sources")}</Link>
          <form action={signOut} className="app-signout">
            <input type="hidden" name="locale" value={locale} />
            <button type="submit" className="link-button">
              {t("signOut")}
            </button>
          </form>
        </nav>
      </header>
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
