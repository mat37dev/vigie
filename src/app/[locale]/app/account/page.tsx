import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@/auth/auth";
import { requireUser } from "@/auth/session";
import { PasswordForm } from "@/components/password-form";
import { pageFrame, pageTitle } from "@/components/ui";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Account" });
  return { title: t("title") };
}

export default async function AccountPage({ params }: Props) {
  const { locale } = await params;
  const user = await requireUser(locale);
  const t = await getTranslations({ locale, namespace: "Account" });

  return (
    <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
      <h1 className={pageTitle}>{t("title")}</h1>
      <p className="mt-3 mb-8 max-w-measure text-muted">{t("signedInAs", { name: user.name, email: user.email })}</p>
      <PasswordForm locale={locale} minLength={PASSWORD_MIN_LENGTH} maxLength={PASSWORD_MAX_LENGTH} />
    </main>
  );
}
