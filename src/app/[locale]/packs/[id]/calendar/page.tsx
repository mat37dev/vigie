import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { cache, Suspense } from "react";
import { KeyDateList } from "@/components/key-date-list";
import { PublicHeader } from "@/components/public-header";
import { button, buttonPrimary, pageFrame, pageTitle, sectionLabel } from "@/components/ui";
import { getDb } from "@/db/client";
import { localized } from "@/inbox/format";
import { type CalendarEntry, dayStatus, formatKeyDate, splitKeyDates, todayIn } from "@/public/calendar";
import { publicMetadata, siteOrigin } from "@/public/metadata";
import { parsePackId, publicCalendarFeedPath, publicCalendarPath, publicPackPath } from "@/public/params";
import { getPublicPack, type PublicPack } from "@/public/queries";

type Props = {
  params: Promise<{ locale: string; id: string }>;
};

// The metadata and the page read the same pack: one query per request.
const loadPack = cache(async (id: string) => {
  const packId = parsePackId(id);
  return packId === null ? null : getPublicPack(getDb(), packId);
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, id } = await params;
  const pack = await loadPack(id);
  if (!pack) {
    notFound();
  }
  const t = await getTranslations({ locale, namespace: "PublicCalendar" });
  const name = localized(pack.config.name, locale);
  const origin = siteOrigin();
  const metadata = publicMetadata({
    locale,
    pathFor: (target) => publicCalendarPath(target, pack.id),
    title: t("metaTitle", { name }),
    description: t("metaDescription", { name }),
    type: "website",
    origin,
  });
  // Lets calendar apps and browsers find the feed from the page.
  return {
    ...metadata,
    alternates: { ...metadata.alternates, types: { "text/calendar": `${origin}${publicCalendarFeedPath(locale, pack.id)}` } },
  };
}

/**
 * The key dates of a pack, readable without an account: the upcoming ones first, the past ones folded away,
 * with the feed to subscribe to. The dates live in the pack files, copied into the database at each collection;
 * which ones are upcoming depends on the day, so the list is read at request time.
 */
export default async function PublicCalendarPage({ params }: Props) {
  const locale = await getLocale();

  return (
    <>
      <PublicHeader locale={locale} current="packs" />
      <Suspense fallback={<main className={`${pageFrame} flex-1`} />}>
        <CalendarContent params={params} />
      </Suspense>
    </>
  );
}

async function CalendarContent({ params }: Props) {
  const { locale, id } = await params;
  const pack = await loadPack(id);
  if (!pack) {
    notFound();
  }
  await connection();
  const t = await getTranslations({ locale, namespace: "PublicCalendar" });
  const name = localized(pack.config.name, locale);
  const today = todayIn(new Date());
  const dates = pack.config.dates ?? [];
  const { upcoming, past } = splitKeyDates(dates, today);

  const feed = `${siteOrigin()}${publicCalendarFeedPath(locale, pack.id)}`;
  // The same address with the webcal scheme opens the calendar app, which subscribes instead of importing once.
  const webcal = feed.replace(/^https?:/, "webcal:");

  return (
    <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
      <p className="mt-0 mb-2">
        <Link href={publicPackPath(locale, pack.id)} className="text-[0.9375rem]">
          <span aria-hidden="true">← </span>
          {t("back", { pack: name })}
        </Link>
      </p>
      <h1 className={pageTitle}>{t("title")}</h1>
      <p className="mt-2 mb-6 max-w-lede text-[1.0625rem] leading-normal">{t("intro", { name })}</p>

      <section aria-label={t("subscribe")} className="mb-10 max-w-measure">
        <p className="m-0 flex flex-wrap gap-3">
          <a href={webcal} className={buttonPrimary} data-subscribe>
            {t("subscribe")}
          </a>
          <a href={publicCalendarFeedPath(locale, pack.id)} download={`vigie-${pack.id}-${locale}.ics`} className={button} data-download>
            {t("download")}
          </a>
        </p>
        <p className="mt-2 mb-0 text-[0.9375rem] text-muted">{t("subscribeHelp")}</p>
      </section>

      {dates.length === 0 ? (
        <p className="max-w-measure font-bold">{t("empty")}</p>
      ) : (
        <>
          <section aria-labelledby="calendar-upcoming" className="mb-10 max-w-measure">
            <h2 id="calendar-upcoming" className={sectionLabel}>
              {t("upcoming")}
            </h2>
            {upcoming.length === 0 ? (
              <p className="m-0">{t("noUpcoming")}</p>
            ) : (
              <KeyDateList entries={await entriesOf(upcoming, pack, locale, today)} />
            )}
          </section>

          {past.length > 0 ? (
            <section className="max-w-measure">
              {/* Past dates matter less than what is coming: folded away, a click from the list. */}
              <details data-past className="group">
                <summary className="inline-flex min-h-11 cursor-pointer items-center gap-2 font-title text-xl text-muted hover:text-ink">
                  <span aria-hidden="true" className="inline-block motion-safe:transition-transform group-open:rotate-90">
                    ›
                  </span>
                  {t("past", { count: past.length })}
                </summary>
                <div className="pt-2">
                  <KeyDateList entries={await entriesOf(past, pack, locale, today)} />
                </div>
              </details>
            </section>
          ) : null}
        </>
      )}
    </main>
  );
}

/** What the list shows of each date, in plain strings. */
async function entriesOf(entries: CalendarEntry[], pack: PublicPack, locale: string, today: string) {
  const t = await getTranslations({ locale, namespace: "PublicCalendar" });
  const axes = new Map(pack.config.axes.map((axis) => [axis.id, localized(axis.name, locale)]));
  return entries.map((entry) => {
    const label = localized(entry.label, locale);
    const status = dayStatus(entry, today);
    const axisName = entry.axis ? axes.get(entry.axis) : undefined;
    return {
      id: entry.id,
      start: entry.start,
      dateLabel: formatKeyDate(entry, locale),
      label,
      status: status ? t(status) : undefined,
      axis: axisName && entry.axis ? { name: axisName, href: publicPackPath(locale, pack.id, { axis: entry.axis }), label: t("axisLabel", { name: axisName }) } : undefined,
      link: entry.link ? { href: entry.link, text: t("moreInfo"), label: t("moreInfoLabel", { label }) } : undefined,
    };
  });
}
