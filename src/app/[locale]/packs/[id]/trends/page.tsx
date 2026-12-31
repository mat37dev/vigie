import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AxesBlock, DailyBlock, FunnelBlock, LangsBlock, RisingBlock } from "@/components/pack-charts";
import { PackTabs } from "@/components/pack-tabs";
import { PublicHeader } from "@/components/public-header";
import { pageFrame, pageTitle } from "@/components/ui";
import { localized } from "@/inbox/format";
import { publicMetadata } from "@/public/metadata";
import { publicTrendsPath } from "@/public/params";
import { requestPack, requestTrends } from "@/public/request";

type Props = {
  params: Promise<{ locale: string; id: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, id } = await params;
  const pack = await requestPack(id);
  if (!pack) {
    notFound();
  }
  const t = await getTranslations({ locale, namespace: "PublicTrends" });
  const name = localized(pack.config.name, locale);
  return publicMetadata({
    locale,
    pathFor: (target) => publicTrendsPath(target, pack.id),
    title: t("metaTitle", { name }),
    description: t("metaDescription", { name }),
    type: "website",
  });
}

/**
 * The trends of a pack: the charts computed from what the watch collected. Volume and axes cover 30 days; the
 * funnel and the language split cover 90, the longest window, since set-aside items are deleted after 90 days.
 */
export default async function PublicTrendsPage({ params }: Props) {
  const locale = await getLocale();

  return (
    <>
      <PublicHeader locale={locale} current="packs" />
      <Suspense fallback={<main className={`${pageFrame} flex-1`} />}>
        <Trends params={params} />
      </Suspense>
    </>
  );
}

async function Trends({ params }: Props) {
  const { locale, id } = await params;
  const pack = await requestPack(id);
  if (!pack) {
    notFound();
  }
  const t = await getTranslations({ locale, namespace: "PublicTrends" });
  const { month, quarter } = await requestTrends(pack.id);

  return (
    <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
      <PackTabs locale={locale} pack={pack} current="trends" />
      <h1 className={pageTitle}>{t("title")}</h1>
      <p className="mt-3 mb-0 max-w-lede text-muted">{t("intro")}</p>
      <div className="mt-8 grid grid-cols-2 gap-10 max-[50rem]:grid-cols-1">
        <RisingBlock locale={locale} stats={month} heading="h2" />
        <DailyBlock locale={locale} stats={month} days={30} heading="h2" />
        <AxesBlock locale={locale} stats={month} days={30} config={pack.config} heading="h2" />
        <FunnelBlock locale={locale} stats={quarter} days={90} heading="h2" />
        <LangsBlock locale={locale} stats={quarter} days={90} heading="h2" />
      </div>
    </main>
  );
}
