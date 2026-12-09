import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { SiteHeader } from "@/components/site-header";
import { buttonPrimary } from "@/components/ui";
import { signIn } from "./actions";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ error?: string }>;
};

const field = "flex flex-col gap-1.5 text-[0.9375rem] font-bold";
const input =
  "min-h-[2.875rem] rounded-lg border-[1.5px] border-line-strong bg-surface px-3 py-2 text-[1.0625rem] font-normal text-inherit focus-visible:border-focus focus-visible:outline-offset-0";

// Reading the query string is request-time work: it stays out of the static page shell.
async function LoginError({ locale, searchParams }: Pick<Props, "searchParams"> & { locale: string }) {
  const { error } = await searchParams;
  if (!error) {
    return null;
  }
  const t = await getTranslations({ locale, namespace: "Login" });
  return (
    <p role="alert" className="m-0 border-l-4 border-error bg-surface px-3.5 py-2.5 font-bold text-error">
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
      <main className="mx-auto w-full max-w-[29rem] flex-1 px-6 pt-14 pb-12 max-sm:px-4">
        <h1 className="mt-0 mb-6 text-[2.75rem] max-sm:text-[2.25rem]">{t("title")}</h1>
        <form action={signIn} className="flex flex-col gap-5">
          <input type="hidden" name="locale" value={locale} />
          <Suspense>
            <LoginError locale={locale} searchParams={searchParams} />
          </Suspense>
          <label className={field}>
            <span>{t("email")}</span>
            <input type="email" name="email" autoComplete="username" required className={input} />
          </label>
          <label className={field}>
            <span>{t("password")}</span>
            <input type="password" name="password" autoComplete="current-password" required className={input} />
          </label>
          <button type="submit" className={`${buttonPrimary} mt-1 w-full`}>
            {t("submit")}
          </button>
        </form>
      </main>
    </>
  );
}
