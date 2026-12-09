import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { SiteHeader } from "@/components/site-header";
import { signIn } from "./actions";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ error?: string }>;
};

// Reading the query string is request-time work: it stays out of the static page shell.
async function LoginError({ locale, searchParams }: Pick<Props, "searchParams"> & { locale: string }) {
  const { error } = await searchParams;
  if (!error) {
    return null;
  }
  const t = await getTranslations({ locale, namespace: "Login" });
  return (
    <p role="alert" className="form-error">
      {t("error")}
    </p>
  );
}

export default async function LoginPage({ params, searchParams }: Props) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Login" });
  const header = await getTranslations({ locale, namespace: "Header" });

  return (
    <>
      <SiteHeader locale={locale} homeLabel={header("home")} />
      <main className="main main-narrow">
        <h1>{t("title")}</h1>
        <form action={signIn} className="form">
          <input type="hidden" name="locale" value={locale} />
          <Suspense>
            <LoginError locale={locale} searchParams={searchParams} />
          </Suspense>
          <label className="field">
            <span>{t("email")}</span>
            <input type="email" name="email" autoComplete="username" required />
          </label>
          <label className="field">
            <span>{t("password")}</span>
            <input type="password" name="password" autoComplete="current-password" required />
          </label>
          <button type="submit" className="button button-primary">
            {t("submit")}
          </button>
        </form>
      </main>
    </>
  );
}
