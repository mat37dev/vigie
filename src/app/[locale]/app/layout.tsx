import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { requireUser } from "@/auth/session";
import { ClientMessages } from "@/components/client-messages";
import { NavCount } from "@/components/nav-count";
import { NavLink } from "@/components/nav-link";
import { SignOutForm } from "@/components/sign-out-form";
import { SiteHeader } from "@/components/site-header";
import { getDb } from "@/db/client";
import { countToReview } from "@/reviews/queries";
import { todayPath } from "@/today/paths";
import { countToSort } from "@/today/queries";

type Props = {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
};

// Every page below needs a session. The check reads the request's cookies, so it is request-time work and
// sits behind a Suspense boundary: nothing private is part of the static shell.
async function Shell({ locale, children }: { locale: string; children: React.ReactNode }) {
  const user = await requireUser(locale);
  const t = await getTranslations({ locale, namespace: "App" });
  // Two light counts per page: the new items of the member's packs, and the sheets others asked them to review.
  const db = getDb();
  const [toSort, toReview] = await Promise.all([countToSort(db, user.handle), countToReview(db, user.id)]);
  const header = await getTranslations({ locale, namespace: "Header" });

  return (
    <>
      <SiteHeader locale={locale} homeLabel={header("home")}>
        <nav className="flex flex-wrap gap-x-6" aria-label={t("navigation")}>
          <NavLink href={todayPath(locale)}>
            {t("today")}
            <NavCount count={toSort} label={t("toSortCount", { count: toSort })} />
          </NavLink>
          <NavLink href={`/${locale}/app/inbox`}>{t("inbox")}</NavLink>
          <NavLink href={`/${locale}/app/retained`}>
            {t("retained")}
            <NavCount count={toReview} label={t("toReviewCount", { count: toReview })} />
          </NavLink>
          <NavLink href={`/${locale}/app/digests`}>{t("digests")}</NavLink>
          <NavLink href={`/${locale}/app/articles`}>{t("articles")}</NavLink>
          <NavLink href={`/${locale}/app/sources`}>{t("sources")}</NavLink>
        </nav>
        <div className="ml-auto flex items-center gap-x-6">
          <NavLink href={`/${locale}/app/account`}>{t("account")}</NavLink>
          <SignOutForm locale={locale} memberId={user.id} label={t("signOut")} />
        </div>
      </SiteHeader>
      {children}
    </>
  );
}

export default async function AppLayout({ children, params }: Props) {
  const { locale } = await params;

  return (
    // For the whole area at once, not page by page: they are sent on the first page, and not again when moving around.
    <ClientMessages
      namespaces={[
        "Account",
        "Add",
        "ArticleForm",
        "Articles",
        "CitedItems",
        "DigestForm",
        "Drafts",
        "ErrorPage",
        "Inbox",
        "MarkdownField",
        "Review",
        "SaveConflict",
        "Sheet",
        "Shortcuts",
      ]}
    >
      <Suspense fallback={null}>
        <Shell locale={locale}>{children}</Shell>
      </Suspense>
    </ClientMessages>
  );
}
