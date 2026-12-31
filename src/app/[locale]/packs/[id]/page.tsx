import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { cache, Suspense } from "react";
import { type ItemFormat, isItemFormat } from "@/collect/format";
import { KeyDateList } from "@/components/key-date-list";
import { LatestItemRow } from "@/components/latest-item-row";
import { AxesBlock, DailyBlock, FunnelBlock, RisingBlock } from "@/components/pack-charts";
import { PackTabs } from "@/components/pack-tabs";
import { LastPageLink, Pagination } from "@/components/pagination";
import { PublicHeader } from "@/components/public-header";
import { ShowcaseList } from "@/components/showcase-list";
import { pageFrame, pageTitle } from "@/components/ui";
import { getDb } from "@/db/client";
import { formatDate, localized } from "@/inbox/format";
import { firstValue, parsePage } from "@/inbox/params";
import { formatKeyDate, splitKeyDates, todayIn } from "@/public/calendar";
import { keptLabel } from "@/public/members";
import { publicMetadata } from "@/public/metadata";
import {
  packQuestion,
  parsePackId,
  publicCalendarPath,
  publicFeedPath,
  publicItemPath,
  publicPackPath,
  publicSelectionPath,
  publicTrendsPath,
  type PublicNewsView,
} from "@/public/params";
import { getPublicPack, listPublicItems } from "@/public/queries";
import { listShowcase, SHOWCASE_PAGE_SIZE } from "@/public/showcase";
import { youtubeThumbnail, youtubeVideoId } from "@/public/youtube";
import { parseAxis } from "@/retained/params";
import { CRITERIA } from "@/sheets/fields";
import { getPackStats, listFirstCollected } from "@/stats/queries";

type Props = {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

type Query = Record<string, string | string[] | undefined>;

/** The formats a visitor can filter the official feed by: those the official sources publish. */
const FEED_FORMATS: readonly ItemFormat[] = ["article", "video", "podcast", "release"];
const KEPT_CARDS = 2;
const NEXT_DATES = 3;

const chip =
  "inline-flex min-h-9 items-center rounded-full border border-line-strong px-3 text-sm text-ink no-underline hover:bg-hover aria-[current=true]:border-ink aria-[current=true]:bg-ink aria-[current=true]:font-bold aria-[current=true]:text-paper";

// The metadata and the page read the same pack: one query per request.
const loadPack = cache(async (id: string) => {
  const packId = parsePackId(id);
  return packId === null ? null : getPublicPack(getDb(), packId);
});

/** The view of the official feed an address asks for; unknown values are left out. */
function viewOf(query: Query, axes: readonly string[]): PublicNewsView {
  const format = firstValue(query.format);
  return {
    axis: parseAxis(firstValue(query.axis), axes),
    format: isItemFormat(format) && FEED_FORMATS.includes(format) ? format : undefined,
    page: parsePage(firstValue(query.page)),
  };
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { locale, id } = await params;
  const pack = await loadPack(id);
  if (!pack) {
    notFound();
  }
  const view = viewOf(await searchParams, pack.config.axes.map((axis) => axis.id));
  const t = await getTranslations({ locale, namespace: "PublicPack" });
  const feed = await getTranslations({ locale, namespace: "PublicFeed" });
  const name = localized(pack.config.name, locale);
  return publicMetadata({
    locale,
    pathFor: (target) => publicPackPath(target, pack.id, view),
    title: t("metaTitle", { name }),
    description: packQuestion(pack.config, locale),
    type: "website",
    feed: { path: publicFeedPath(locale, pack.id), title: feed("feedName", { name }) },
  });
}

/**
 * The news of a pack, its first tab: the latest items the team kept, the official feed as it arrives, and a
 * column of charts and next dates. Everything is read at request time, so the page follows each collection.
 */
export default async function PublicPackNewsPage({ params, searchParams }: Props) {
  const locale = await getLocale();

  return (
    <>
      <PublicHeader locale={locale} current="packs" />
      <Suspense fallback={<main className={`${pageFrame} flex-1`} />}>
        <PackNews params={params} searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function PackNews({ params, searchParams }: Props) {
  const { locale, id } = await params;
  const pack = await loadPack(id);
  if (!pack) {
    notFound();
  }
  await connection();
  const query = await searchParams;
  const t = await getTranslations({ locale, namespace: "PublicNews" });
  const packText = await getTranslations({ locale, namespace: "PublicPack" });
  const showcase = await getTranslations({ locale, namespace: "Showcase" });
  const formats = await getTranslations({ locale, namespace: "Formats" });
  const pub = await getTranslations({ locale, namespace: "Public" });
  const item = await getTranslations({ locale, namespace: "PublicItem" });
  const calendar = await getTranslations({ locale, namespace: "PublicCalendar" });
  const db = getDb();
  const now = new Date();

  const axes = pack.config.axes.map((axis) => ({ id: axis.id, name: localized(axis.name, locale) }));
  const axisNames = new Map(axes.map((axis) => [axis.id, axis.name]));
  const view = viewOf(query, axes.map((axis) => axis.id));
  const page = view.page ?? 1;
  const loadStats = async () => {
    const firstCollectedAt = (await listFirstCollected(db, [pack.id])).get(pack.id) ?? null;
    return Promise.all([
      getPackStats(db, { pack, firstCollectedAt, now, days: 7, parts: ["rising", "daily"] }),
      getPackStats(db, { pack, firstCollectedAt, now, days: 30, parts: ["byAxis", "funnel"] }),
    ]);
  };
  const [kept, feed, [week, month]] = await Promise.all([
    listPublicItems(db, { packId: pack.id, page: 1, limit: KEPT_CARDS }),
    listShowcase(db, { packId: pack.id, page, axis: view.axis, format: view.format }),
    loadStats(),
  ]);
  const lastPage = Math.max(1, Math.ceil(feed.total / SHOWCASE_PAGE_SIZE));
  const name = localized(pack.config.name, locale);
  const upcoming = splitKeyDates(pack.config.dates ?? [], todayIn(now)).upcoming.slice(0, NEXT_DATES);

  return (
    <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
      <PackTabs locale={locale} pack={pack} current="news" />
      <h1 className={`${pageTitle} max-w-lede`}>{packQuestion(pack.config, locale)}</h1>
      {pack.archivedAt ? (
        <p role="note" className="mt-3 mb-0 max-w-lede border-l-4 border-line bg-surface px-3.5 py-2.5">
          {packText("archived")}
        </p>
      ) : null}

      <div className="mt-8 grid grid-cols-[minmax(0,1fr)_20rem] gap-10 max-[60rem]:grid-cols-1">
        <div className="min-w-0">
          <section data-kept-cards aria-labelledby="kept-title" className="mb-10">
            <h2 id="kept-title" className="m-0 text-[1.75rem]">
              {t("keptTitle")}
            </h2>
            {kept.items.length === 0 ? (
              <p className="mt-2 mb-0 max-w-measure text-muted">{t("keptEmpty")}</p>
            ) : (
              <>
                <ul className="m-0 list-none p-0">
                  {kept.items.map((entry) => (
                    <LatestItemRow
                      key={entry.id}
                      title={entry.title}
                      href={publicItemPath(locale, entry.id)}
                      pack={{ name, href: publicPackPath(locale, pack.id) }}
                      keptLabel={keptLabel(item, entry, (date) => formatDate(date, locale))}
                      scoreLabel={pub("score", { score: entry.score, total: CRITERIA.length })}
                      summary={entry.summary}
                      summaryLang={entry.summaryLang}
                      langBadge={
                        entry.summaryLang === locale
                          ? undefined
                          : { code: entry.summaryLang.toUpperCase(), label: pub(`summaryLang.${entry.summaryLang}`) }
                      }
                    />
                  ))}
                </ul>
                <p className="mt-3 mb-0 text-[0.9375rem]">
                  <Link href={publicSelectionPath(locale, pack.id)}>{t("keptAll", { count: kept.packTotal })}</Link>
                </p>
              </>
            )}
          </section>

          <nav aria-label={t("filtersLabel")} className="mb-4 flex flex-col gap-2">
            <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
              {[undefined, ...axes].map((axis) => (
                <li key={axis?.id ?? "all"}>
                  <Link
                    href={publicPackPath(locale, pack.id, { ...view, axis: axis?.id, page: 1 })}
                    aria-current={view.axis === axis?.id ? "true" : undefined}
                    className={chip}
                  >
                    {axis ? axis.name : t("anyAxis")}
                  </Link>
                </li>
              ))}
            </ul>
            <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
              {[undefined, ...FEED_FORMATS].map((format) => (
                <li key={format ?? "all"}>
                  <Link
                    href={publicPackPath(locale, pack.id, { ...view, format, page: 1 })}
                    aria-current={view.format === format ? "true" : undefined}
                    className={chip}
                  >
                    {format ? formats(format) : t("anyFormat")}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>

          {feed.items.length === 0 && feed.total > 0 ? (
            <LastPageLink locale={locale} href={publicPackPath(locale, pack.id, { ...view, page: lastPage })} />
          ) : (
            <ShowcaseList
              title={showcase("title")}
              unsortedLabel={showcase("unsorted")}
              intro={showcase("intro")}
              newTabLabel={showcase("newTab")}
              emptyText={showcase("empty")}
              rows={feed.items.map((entry) => {
                const video = youtubeVideoId(entry.url);
                return {
                  id: entry.id,
                  title: entry.title,
                  href: entry.url,
                  sourceName: entry.sourceName,
                  dateLabel: formatDate(entry.publishedAt ?? entry.collectedAt, locale),
                  format: { kind: entry.format, label: formats(entry.format) },
                  axes: entry.axes.map((axis) => axisNames.get(axis) ?? axis),
                  thumbnail: video ? youtubeThumbnail(video) : null,
                  kept: entry.kept ? { label: showcase("kept"), href: publicItemPath(locale, entry.id) } : undefined,
                };
              })}
            />
          )}
          <Pagination
            locale={locale}
            page={page}
            lastPage={lastPage}
            pathFor={(target) => publicPackPath(locale, pack.id, { ...view, page: target })}
          />
        </div>

        <aside aria-label={t("asideLabel")} className="flex flex-col gap-8">
          <RisingBlock locale={locale} stats={week} heading="h2" />
          <DailyBlock locale={locale} stats={week} days={7} heading="h2" />
          <AxesBlock locale={locale} stats={month} days={30} config={pack.config} heading="h2" />
          <FunnelBlock locale={locale} stats={month} days={30} heading="h2" />
          <p className="m-0 text-[0.9375rem]">
            <Link href={publicTrendsPath(locale, pack.id)}>{t("trendsLink")}</Link>
          </p>
          <section data-next-dates>
            <h2 className="mt-0 mb-2 font-sans text-base font-bold tracking-normal">{t("datesTitle")}</h2>
            {upcoming.length === 0 ? (
              <p className="m-0 text-sm text-muted">{t("datesEmpty")}</p>
            ) : (
              <KeyDateList
                entries={upcoming.map((entry) => ({
                  id: entry.id,
                  start: entry.start,
                  dateLabel: formatKeyDate(entry, locale),
                  label: localized(entry.label, locale),
                  link: entry.link
                    ? {
                        href: entry.link,
                        text: calendar("moreInfo"),
                        label: calendar("moreInfoLabel", { label: localized(entry.label, locale) }),
                      }
                    : undefined,
                }))}
              />
            )}
            <p className="mt-2 mb-0 text-[0.9375rem]">
              <Link href={publicCalendarPath(locale, pack.id)}>{t("datesAll")}</Link>
            </p>
          </section>
        </aside>
      </div>
    </main>
  );
}
