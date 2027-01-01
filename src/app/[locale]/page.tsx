import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { FunnelChart } from "@/components/charts/funnel-chart";
import { NotEnoughData } from "@/components/charts/not-enough-data";
import { RisingList } from "@/components/charts/rising-list";
import { HomeFeedList } from "@/components/home-feed-list";
import { PublicHeader } from "@/components/public-header";
import { button, pageFrame } from "@/components/ui";
import { formatDate, formatDateTime, localized } from "@/inbox/format";
import { CRITERIA } from "@/sheets/fields";
import type { HomeCard } from "@/public/home";
import { requestHome, requestPublicPacks } from "@/public/request";
import { keptLabel } from "@/public/members";
import { publicMetadata } from "@/public/metadata";
import {
  packQuestion,
  publicHomePath,
  publicItemPath,
  publicPackPath,
  publicSiteFeedPath,
  publicSiteMethodPath,
  REPOSITORY,
} from "@/public/params";
import { homePreview } from "@/public/preview";
import { MIN_DAYS_OF_DATA, type PackStats } from "@/stats/queries";
import { RISING_MIN_DAYS } from "@/stats/rising";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Home" });
  const feed = await getTranslations({ locale, namespace: "PublicFeed" });
  // The addresses are those of the running server, which a build may not know. The frame of the page stays static.
  await connection();
  return publicMetadata({
    locale,
    pathFor: publicHomePath,
    title: t("metaTitle"),
    description: t("description"),
    type: "website",
    feeds: [{ path: publicSiteFeedPath(locale), title: feed("siteFeedName") }],
    preview: { path: publicHomePath(locale), texts: homePreview(t) },
  });
}

/**
 * The front page of the watch: the figures of the site, a card per pack with what the team featured and the
 * latest of its official feed, what is rising and the sorting funnel of each pack, then the open source notice.
 * The packs and their figures come from the cache of the public pages, inside a Suspense boundary: the frame stays
 * static.
 */
export default async function HomePage() {
  const locale = await getLocale();
  const t = await getTranslations({ locale, namespace: "Home" });

  return (
    <>
      <PublicHeader locale={locale} current="home" />
      <main className={`${pageFrame} flex-1 pb-16`}>
        <Suspense fallback={<div className="min-h-[60vh]" />}>
          <Front locale={locale} />
        </Suspense>
        <aside
          data-open-source
          className="mt-14 max-w-lede rounded-lg border-[1.5px] border-dashed border-line-strong px-5 py-4 text-[0.9375rem]"
        >
          <p className="m-0">{t("openSource")}</p>
          <p className="mt-3 mb-0">
            <a href={REPOSITORY} className={button}>
              {t("repository")}
            </a>
          </p>
        </aside>
      </main>
    </>
  );
}

async function Front({ locale }: { locale: string }) {
  const t = await getTranslations({ locale, namespace: "Home" });
  const feedText = await getTranslations({ locale, namespace: "PublicFeed" });
  const [followed, { totals, packs: shown }] = await Promise.all([requestPublicPacks(), requestHome()]);
  const stats = followed.flatMap((pack) => {
    const found = shown.find((entry) => entry.packId === pack.id);
    return found ? [{ card: { pack, featured: found.featured, feed: found.feed }, month: found.month }] : [];
  });
  const cards = stats.map(({ card }) => card);
  const names = cards.map((card) => localized(card.pack.config.name, locale));
  const packs = new Intl.ListFormat(locale, { type: "conjunction" }).format(names);

  return (
    <>
      <section className="pt-[clamp(2.5rem,7vw,4.5rem)] pb-10">
        <h1 className="m-0 max-w-[22ch] text-[clamp(2.25rem,5.5vw,3.5rem)] leading-[1.08]">
          {t("headline", { packs })}
        </h1>
        <p className="mt-5 mb-0 max-w-lede text-[clamp(1.125rem,2.2vw,1.3125rem)] leading-[1.45]">{t("lede")}</p>
        <dl
          data-site-totals
          aria-label={t("statsLabel")}
          className="mt-8 mb-0 grid max-w-[48rem] grid-cols-4 gap-6 max-sm:grid-cols-2"
        >
          <Figure value={totals.collected.toLocaleString(locale)} label={t("statCollected", { count: totals.collected })} />
          <Figure value={totals.passed.toLocaleString(locale)} label={t("statPassed", { count: totals.passed })} />
          <Figure value={totals.kept.toLocaleString(locale)} label={t("statKept", { count: totals.kept })} />
          <Figure
            value={totals.lastCollectionAt ? formatDateTime(totals.lastCollectionAt, locale) : "–"}
            label={totals.lastCollectionAt ? t("statLast") : t("statNever")}
            small
          />
        </dl>
      </section>

      {cards.length === 0 ? (
        <p className="m-0">{t("noPacks")}</p>
      ) : (
        <>
          <section aria-label={t("packsLabel")}>
            <ul className="m-0 grid list-none grid-cols-2 gap-x-8 gap-y-10 p-0 max-[52rem]:grid-cols-1">
              {cards.map((card) => (
                <PackCard key={card.pack.id} locale={locale} card={card} />
              ))}
            </ul>
            <p className="mt-8 mb-0 text-[0.9375rem]">
              {/* A file for feed readers, not a page: a plain link, not a client-side navigation. */}
              <a href={publicSiteFeedPath(locale)} type="application/rss+xml" data-feed-link>
                {feedText("siteFeedLink")}
              </a>
            </p>
          </section>

          <section data-home-rising aria-labelledby="rising-title" className="mt-14">
            <h2 id="rising-title" className="m-0 text-[2rem]">
              {t("risingTitle")}
            </h2>
            <p className="mt-2 mb-5 max-w-lede text-muted">{t("risingIntro")}</p>
            <div className="grid grid-cols-2 gap-8 max-[52rem]:grid-cols-1">
              {stats.map(({ card, month }) => (
                <PackRising key={card.pack.id} locale={locale} card={card} stats={month} />
              ))}
            </div>
          </section>

          <section data-home-funnel aria-labelledby="funnel-title" className="mt-14">
            <h2 id="funnel-title" className="m-0 text-[2rem]">
              {t("funnelTitle")}
            </h2>
            <p className="mt-2 mb-5 max-w-lede text-muted">{t("funnelIntro")}</p>
            <div className="grid grid-cols-2 gap-8 max-[52rem]:grid-cols-1">
              {stats.map(({ card, month }) => (
                <PackFunnel key={card.pack.id} locale={locale} card={card} stats={month} />
              ))}
            </div>
            <p className="mt-5 mb-0">
              <Link href={publicSiteMethodPath(locale)}>{t("methodLink")}</Link>
            </p>
          </section>
        </>
      )}
    </>
  );
}

function Figure({ value, label, small }: { value: string; label: string; small?: boolean }) {
  return (
    // The term comes first for screen readers; the figure is drawn above it.
    <div className="flex flex-col-reverse border-t-2 border-ink pt-2">
      <dt className="mt-1 text-sm text-muted">{label}</dt>
      <dd className={`m-0 font-bold tabular-nums ${small ? "text-[1.25rem] leading-[1.6]" : "text-[2rem] leading-none"}`}>
        {value}
      </dd>
    </div>
  );
}

const cardLabel = "mt-5 mb-2 flex items-center gap-2 text-sm font-bold tracking-[0.04em] text-muted uppercase";

async function PackCard({ locale, card }: { locale: string; card: HomeCard }) {
  const t = await getTranslations({ locale, namespace: "Home" });
  const showcase = await getTranslations({ locale, namespace: "Showcase" });
  const formats = await getTranslations({ locale, namespace: "Formats" });
  const pub = await getTranslations({ locale, namespace: "Public" });
  const item = await getTranslations({ locale, namespace: "PublicItem" });
  const { pack, featured, feed } = card;
  const name = localized(pack.config.name, locale);
  const href = publicPackPath(locale, pack.id);

  return (
    <li data-pack={pack.id} className="flex flex-col border-t-2 border-ink pt-3">
      <h2 className="mt-0 mb-1 text-[1.75rem]">
        <Link href={href} className="text-inherit no-underline hover:underline">
          {name}
        </Link>
      </h2>
      <p className="m-0 max-w-measure text-[1.0625rem] leading-[1.4]">{packQuestion(pack.config, locale)}</p>

      <h3 className={cardLabel}>
        <span aria-hidden="true" className="size-2 rounded-full bg-signal" />
        {t("featured")}
      </h3>
      {featured ? (
        <div data-featured className="rounded-lg border border-line bg-surface px-4 py-3">
          <p className="m-0 font-bold leading-[1.3] wrap-anywhere">
            <Link href={publicItemPath(locale, featured.id)}>{featured.title}</Link>
          </p>
          <p lang={featured.summaryLang} className="mt-1.5 mb-1.5 line-clamp-3 text-[0.9375rem] leading-[1.45]">
            {featured.summary}
          </p>
          <p className="m-0 text-sm text-muted">
            {[
              keptLabel(item, featured, (date) => formatDate(date, locale)),
              pub("score", { score: featured.score, total: CRITERIA.length }),
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
      ) : (
        <p className="m-0 text-[0.9375rem] text-muted">{t("featuredEmpty")}</p>
      )}

      <h3 className={cardLabel}>
        {t("feed")}
        <span className="rounded border border-dashed border-line-strong px-1.5 py-px text-[0.75rem] tracking-normal normal-case">
          {showcase("unsorted")}
        </span>
      </h3>
      {feed.length === 0 ? (
        <p className="m-0 text-[0.9375rem] text-muted">{t("feedEmpty")}</p>
      ) : (
        <HomeFeedList
          newTabLabel={showcase("newTab")}
          rows={feed.map((entry) => ({
            id: entry.id,
            title: entry.title,
            href: entry.url,
            sourceName: entry.sourceName,
            dateLabel: formatDate(entry.publishedAt ?? entry.collectedAt, locale),
            format: { kind: entry.format, label: formats(entry.format) },
            kept: entry.kept ? { label: showcase("kept"), href: publicItemPath(locale, entry.id) } : undefined,
          }))}
        />
      )}
      <p className="mt-4 mb-0">
        <Link href={href} className="font-bold">
          {t("packAll", { name })} →
        </Link>
      </p>
    </li>
  );
}

async function PackRising({
  locale,
  card,
  stats,
}: {
  locale: string;
  card: HomeCard;
  stats: Pick<PackStats, "rising" | "risingReady">;
}) {
  const t = await getTranslations({ locale, namespace: "Charts" });
  return (
    <div data-chart="rising">
      <h3 className="mt-0 mb-2 font-sans text-base font-bold tracking-normal">
        {localized(card.pack.config.name, locale)}
      </h3>
      {stats.risingReady ? (
        <RisingList
          terms={stats.rising}
          countLabel={(term) => t("risingCount", { current: term.current, previous: term.previous })}
          emptyText={t("risingEmpty")}
        />
      ) : (
        <NotEnoughData text={t("notEnough", { days: RISING_MIN_DAYS })} />
      )}
    </div>
  );
}

async function PackFunnel({
  locale,
  card,
  stats,
}: {
  locale: string;
  card: HomeCard;
  stats: Pick<PackStats, "funnel" | "daysOfData">;
}) {
  const t = await getTranslations({ locale, namespace: "Charts" });
  return (
    <div data-chart="funnel">
      <h3 className="mt-0 mb-2 font-sans text-base font-bold tracking-normal">
        {localized(card.pack.config.name, locale)}
      </h3>
      {stats.daysOfData >= MIN_DAYS_OF_DATA ? (
        <FunnelChart
          funnel={stats.funnel}
          title={t("funnelChart", { days: 30 })}
          labels={{ collected: t("funnelCollected"), passed: t("funnelPassed"), sorted: t("funnelSorted"), kept: t("funnelKept") }}
        />
      ) : (
        <NotEnoughData text={t("notEnough", { days: MIN_DAYS_OF_DATA })} />
      )}
    </div>
  );
}
