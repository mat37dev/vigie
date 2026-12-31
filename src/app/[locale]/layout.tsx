import type { Metadata, Viewport } from "next";
import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { ClientMessages } from "@/components/client-messages";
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
        {/* What the error page reads: the rest of the public pages is translated on the server. */}
        <ClientMessages namespaces={["ErrorPage", "Header", "Public"]}>
          {/* While the undo bar of the inbox is fixed at the bottom, the page keeps room for it. */}
          <div className="flex min-h-screen flex-col has-[[data-undo-bar]]:pb-[calc(5.5rem+env(safe-area-inset-bottom))]">
            {children}
            <footer className="mx-auto w-full max-w-page border-t border-line px-6 pt-5 pb-7 text-sm text-muted max-sm:px-4">
              <p className="m-0">{t("disclaimer")}</p>
            </footer>
          </div>
        </ClientMessages>
      </body>
    </html>
  );
}
