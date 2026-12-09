import type { Metadata, Viewport } from "next";
import { hasLocale, NextIntlClientProvider } from "next-intl";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { LOCALES } from "@/i18n/config";
import { routing } from "@/i18n/routing";
import { bodyFont, displayFont, stencilFont } from "../fonts";
import "../globals.css";

export function generateStaticParams() {
  return LOCALES.map((locale) => ({ locale }));
}

// Lets the fixed bottom bar of the inbox clear the home indicator on phones.
export const viewport: Viewport = { viewportFit: "cover" };

type Props = {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
};

export async function generateMetadata({
  params,
}: Pick<Props, "params">): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Home" });
  return { title: t("title"), description: t("description") };
}

export default async function LocaleLayout({ children, params }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }
  const t = await getTranslations({ locale, namespace: "Footer" });

  return (
    <html lang={locale} className={`${bodyFont.variable} ${displayFont.variable} ${stencilFont.variable}`}>
      <body>
        <NextIntlClientProvider>
          <div className="site">
            {children}
            <footer className="footer">
              <p>{t("disclaimer")}</p>
            </footer>
          </div>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
