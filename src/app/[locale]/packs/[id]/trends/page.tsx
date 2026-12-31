import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AxesBlock, DailyBlock, FunnelBlock, KeptBlocks, LangsBlock, RisingBlock } from "@/components/pack-charts";
import { PackTabs } from "@/components/pack-tabs";
import { PublicHeader } from "@/components/public-header";
import { pageFrame, pageTitle, toggleDivider, toggleGroup, toggleLink } from "@/components/ui";
import { localized } from "@/inbox/format";
import { publicMetadata } from "@/public/metadata";
import { parseTrendsWindow, publicSelectionPath, publicTrendsPath, TRENDS_WINDOWS } from "@/public/params";
import { requestPack, requestTrends } from "@/public/request";
import { MIN_DAYS_OF_DATA } from "@/stats/queries";

type Props = {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { locale, id } = await params;
  const pack = await requestPack(id);
  if (!pack) {
    notFound();
  }
  const days = parseTrendsWindow((await searchParams).window);
  const t = await getTranslations({ locale, namespace: "PublicTrends" });
  const name = localized(pack.config.name, locale);
  return publicMetadata({
    locale,
    pathFor: (target) => publicTrendsPath(target, pack.id, { window: days }),
    title: t("metaTitle", { name }),
    description: t("metaDescription", { name }),
    type: "website",
  });
}

/**
 * The trends of a pack: the charts computed from what the watch collected, over the period the visitor
 * picks: 7, 30 or 90 days. The longest is 90, since set-aside items are deleted after 90 days. What is rising always
 * compares this week with the one before.
 */
export default async function PublicTrendsPage({ params, searchParams }: Props) {
  const locale = await getLocale();

  return (
    <>
      <PublicHeader locale={locale} current="packs" />
      <Suspense fallback={<main className={`${pageFrame} flex-1`} />}>
        <Trends params={params} searchParams={searchParams} />
      </Suspense>
    </>
  );
}

/** The grid cell of the daily chart: beside as many charts as its rows of ten bars are tall. */
function dailyCell(shownDays: number): string {
  if (shownDays <= 10) return "";
  return shownDays <= 30 ? "min-[50rem]:row-span-2" : "min-[50rem]:col-start-2 min-[50rem]:row-span-4 min-[50rem]:row-start-1";
}

async function Trends({ params, searchParams }: Props) {
  const { locale, id } = await params;
  const pack = await requestPack(id);
  if (!pack) {
    notFound();
  }
  const t = await getTranslations({ locale, namespace: "PublicTrends" });
  const days = parseTrendsWindow((await searchParams).window);
  const stats = await requestTrends(pack.id, days);
  const partial = stats.daysOfData >= MIN_DAYS_OF_DATA && stats.daysOfData < days;

  return (
    <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
      <PackTabs locale={locale} pack={pack} current="trends" />
      <h1 className={pageTitle}>{t("title")}</h1>
      <p className="mt-3 mb-0 max-w-lede text-muted">{t("intro")}</p>
      <div className="mt-6 flex flex-wrap items-center gap-2">
        <span id="trends-window" className="text-sm font-bold">
          {t("window")}
        </span>
        <nav className={toggleGroup} aria-labelledby="trends-window">
          {TRENDS_WINDOWS.map((choice, index) => (
            <Link
              key={choice}
              href={publicTrendsPath(locale, pack.id, { window: choice })}
              aria-current={choice === days ? "true" : undefined}
              className={index === 0 ? toggleLink : `${toggleLink} ${toggleDivider}`}
            >
              {t("windowDays", { days: choice })}
            </Link>
          ))}
        </nav>
      </div>
      {partial ? (
        <p data-partial className="mt-2 mb-0 text-sm text-muted">
          {t("partial", { days: stats.daysOfData })}
        </p>
      ) : null}
      <div className="mt-8 grid grid-cols-2 grid-rows-[auto_auto_auto_1fr] gap-10 max-[50rem]:grid-cols-1">
        <RisingBlock locale={locale} stats={stats} heading="h2" />
        <div className={dailyCell(stats.daysOfData)}>
          <DailyBlock locale={locale} stats={stats} days={days} heading="h2" />
        </div>
        <AxesBlock
          locale={locale}
          stats={stats}
          days={days}
          config={pack.config}
          heading="h2"
          selectionPath={(axis) => publicSelectionPath(locale, pack.id, { axis, period: `${days}d` })}
        />
        <FunnelBlock locale={locale} stats={stats} days={days} heading="h2" />
        <LangsBlock locale={locale} stats={stats} days={days} heading="h2" />
      </div>
      <KeptBlocks
        locale={locale}
        stats={stats}
        days={days}
        config={pack.config}
        kept={pack.retained}
        selectionPath={(filter) => publicSelectionPath(locale, pack.id, filter && { ...filter, period: `${days}d` })}
      />
    </main>
  );
}
