import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { formatDate, localized } from "@/inbox/format";
import type { PackConfig } from "@/packs/schema";
import { hasDayLabel, shortDay } from "@/public/chart-labels";
import { MIN_DAYS_OF_DATA, type PackStats, type PackStatsPart } from "@/stats/queries";
import { RISING_MIN_DAYS } from "@/stats/rising";
import { BarChart } from "./charts/bar-chart";
import { FunnelChart } from "./charts/funnel-chart";
import { ImpactSplit } from "./charts/impact-split";
import { LangSplit } from "./charts/lang-split";
import { NotEnoughData } from "./charts/not-enough-data";
import { RisingList } from "./charts/rising-list";

/*
 * The charts of a pack with their headings, as the news and trends pages show them. Each one gives way to a
 * "not enough data yet" notice while the pack has fewer than `MIN_DAYS_OF_DATA` days of items.
 */

/** What a chart draws from: its own figures, and whether the pack has enough data. */
type ChartProps<Part extends PackStatsPart> = {
  locale: string;
  stats: Pick<PackStats, Part | "daysOfData" | "risingReady">;
  days: number;
  heading?: "h2" | "h3";
};

const headingClass = "mt-0 mb-2 font-sans text-base font-bold tracking-normal";

function Heading({ level = "h3", children }: { level?: "h2" | "h3"; children: React.ReactNode }) {
  const Tag = level;
  return <Tag className={headingClass}>{children}</Tag>;
}

/** What a bar says in its tooltip and to screen readers, such as "Security: 12 items". */
async function valueTexts(locale: string) {
  const t = await getTranslations({ locale, namespace: "Charts" });
  return (label: string, count: number) => t("barValue", { label, count });
}

const enough = (stats: Pick<PackStats, "daysOfData">) => stats.daysOfData >= MIN_DAYS_OF_DATA;

/**
 * The rising terms of a pack with their last weeks, without a heading: the home page has one of its own. Every page
 * that names a rising term shows its weeks, from the same figures.
 */
export async function RisingTerms({ locale, stats }: { locale: string; stats: Pick<PackStats, "rising" | "risingReady"> }) {
  const t = await getTranslations({ locale, namespace: "Charts" });
  if (!stats.risingReady) {
    return <NotEnoughData text={t("notEnough", { days: RISING_MIN_DAYS })} />;
  }
  return (
    <RisingList
      terms={stats.rising}
      countLabel={(term) => t("risingCount", { current: term.current, previous: term.previous })}
      weeksLabel={({ term, weeks }) => {
        // The weeks without data all come first: saying how many there are is shorter than naming each.
        const counts = weeks.flatMap((week) => week.count ?? []);
        const label = t("risingWeeks", { term, count: counts.length, counts: counts.join(", ") });
        const missing = weeks.length - counts.length;
        return missing > 0 ? `${label} ${t("risingWeeksMissing", { count: missing })}` : label;
      }}
      weekText={({ from, to, count }) => {
        const days = { from: shortDay(from, locale), to: shortDay(to, locale) };
        return count === null ? t("risingWeekMissing", days) : t("risingWeek", { ...days, count });
      }}
      note={t("risingNote")}
      missingNote={t("risingNoteMissing")}
      emptyText={t("risingEmpty")}
    />
  );
}

export async function RisingBlock({ locale, stats, heading }: Omit<ChartProps<"rising">, "days">) {
  const t = await getTranslations({ locale, namespace: "Charts" });
  return (
    <section data-chart="rising">
      <Heading level={heading}>{t("risingTitle")}</Heading>
      <p className="mt-0 mb-2 text-sm text-muted">{t("risingIntro")}</p>
      <RisingTerms locale={locale} stats={stats} />
    </section>
  );
}

export async function DailyBlock({ locale, stats, days, heading }: ChartProps<"daily">) {
  const t = await getTranslations({ locale, namespace: "Charts" });
  // The days before the first item of the pack are left out: nothing was collected then, which is not a count of 0.
  const daily = stats.daily.slice(-Math.max(stats.daysOfData, 1));
  const first = daily[0]?.day;
  const last = daily.at(-1)?.day;
  return (
    <section data-chart="daily">
      <Heading level={heading}>{t("dailyTitle")}</Heading>
      {enough(stats) && first && last ? (
        <BarChart
          orientation="vertical"
          title={t("dailyChart", { from: formatDate(new Date(`${first}T12:00:00Z`), locale), to: formatDate(new Date(`${last}T12:00:00Z`), locale) })}
          valueText={await valueTexts(locale)}
          bars={daily.map((day, index) => ({
            label: hasDayLabel(index, daily.length) ? shortDay(day.day, locale) : "",
            srLabel: shortDay(day.day, locale),
            value: day.count,
          }))}
        />
      ) : (
        <NotEnoughData text={t("notEnough", { days: MIN_DAYS_OF_DATA })} />
      )}
      <p className="mt-1 mb-0 text-xs text-muted">{t("window", { days })}</p>
    </section>
  );
}

/**
 * With `selectionPath`, each bar leads to the selection of its axis. The bars count the items past the filter and the
 * selection only has those the team kept, so the links and a note say so.
 */
export async function AxesBlock({
  locale,
  stats,
  days,
  config,
  heading,
  selectionPath,
}: ChartProps<"byAxis"> & { config: PackConfig; selectionPath?: (axis: string) => string }) {
  const t = await getTranslations({ locale, namespace: "Charts" });
  const names = new Map(config.axes.map((axis) => [axis.id, localized(axis.name, locale)]));
  return (
    <section data-chart="axes">
      <Heading level={heading}>{t("axesTitle")}</Heading>
      {enough(stats) ? (
        <>
          <BarChart
            orientation="horizontal"
            title={t("axesChart", { days })}
            valueText={await valueTexts(locale)}
            bars={stats.byAxis.map(({ axis, count }) => {
              const label = names.get(axis) ?? axis;
              return { label, value: count, link: selectionPath && { href: selectionPath(axis), label: t("axisLink", { label, count }) } };
            })}
          />
          {selectionPath ? <p className="mt-1 mb-0 text-xs text-muted">{t("axesNote")}</p> : null}
        </>
      ) : (
        <NotEnoughData text={t("notEnough", { days: MIN_DAYS_OF_DATA })} />
      )}
    </section>
  );
}

export async function FunnelBlock({ locale, stats, days, heading }: ChartProps<"funnel">) {
  const t = await getTranslations({ locale, namespace: "Charts" });
  return (
    <section data-chart="funnel">
      <Heading level={heading}>{t("funnelTitle")}</Heading>
      {enough(stats) ? (
        <FunnelChart
          funnel={stats.funnel}
          title={t("funnelChart", { days })}
          valueText={await valueTexts(locale)}
          labels={{ collected: t("funnelCollected"), passed: t("funnelPassed"), sorted: t("funnelSorted"), kept: t("funnelKept") }}
        />
      ) : (
        <NotEnoughData text={t("notEnough", { days: MIN_DAYS_OF_DATA })} />
      )}
      <p className="mt-1 mb-0 text-xs text-muted">{t("window", { days })}</p>
    </section>
  );
}

export async function LangsBlock({ locale, stats, days, heading }: ChartProps<"langs">) {
  const t = await getTranslations({ locale, namespace: "Charts" });
  return (
    <section data-chart="langs">
      <Heading level={heading}>{t("langsTitle")}</Heading>
      {enough(stats) ? (
        <LangSplit
          langs={stats.langs}
          title={t("langsChart", { days })}
          labels={{ fr: t("langFr"), en: t("langEn"), collected: t("langCollected"), kept: t("langKept") }}
          shareLabel={(lang, percent) => t("share", { lang, percent })}
          rowText={(label, shares) => t("shareRow", { label, shares })}
        />
      ) : (
        <NotEnoughData text={t("notEnough", { days: MIN_DAYS_OF_DATA })} />
      )}
    </section>
  );
}

/** The label of a tag, cut when it would leave too little room for the bars on a phone; its tooltip has it whole. */
const TAG_LABEL_LENGTH = 20;
const tagLabel = (tag: string) => (tag.length <= TAG_LABEL_LENGTH ? tag : `${tag.slice(0, TAG_LABEL_LENGTH - 1)}…`);

/**
 * What the team kept over the period: the impact of the items per axis, and their most frequent tags. These two count
 * as the selection does, by the day an item was kept and the axis of its sheet, so each bar leads to exactly the
 * items it counts. The other charts go by the day of collection, and the section says so. A single sheet is enough to
 * show it: these are counts, not a trend that needs days of collection.
 */
export async function KeptBlocks({
  locale,
  stats,
  days,
  config,
  kept,
  selectionPath,
}: {
  locale: string;
  stats: Pick<PackStats, "impact" | "tags">;
  days: number;
  config: PackConfig;
  /** Items the pack has kept, whatever the period. */
  kept: number;
  /** The selection filtered by an axis or a tag over the period of the charts; whole without a filter. */
  selectionPath: (filter?: { axis: string } | { tag: string }) => string;
}) {
  const t = await getTranslations({ locale, namespace: "Charts" });
  const sheet = await getTranslations({ locale, namespace: "Sheet" });
  const valueText = await valueTexts(locale);
  const names = new Map(config.axes.map((axis) => [axis.id, localized(axis.name, locale)]));
  const count = stats.impact.reduce((sum, { high, medium, low }) => sum + high + medium + low, 0);
  const { top, total } = stats.tags;

  return (
    <section data-kept-charts className="mt-12 border-t border-line pt-8">
      <h2 className="mt-0 mb-2 text-2xl">{t("keptTitle")}</h2>
      {count === 0 ? (
        <p data-kept-empty className="m-0 max-w-lede text-muted">
          {kept === 0 ? (
            t("keptNever")
          ) : (
            <>
              {t("keptNone", { days })} <Link href={selectionPath()}>{t("keptAll")}</Link>
            </>
          )}
        </p>
      ) : (
        <>
          <p className="mt-0 mb-6 max-w-measure text-sm text-muted">{t("keptIntro", { count, days })}</p>
          <div className="grid grid-cols-2 gap-10 max-[50rem]:grid-cols-1">
            <section data-chart="impact" className="min-w-0">
              <Heading>{t("impactTitle")}</Heading>
              <ImpactSplit
                title={t("impactChart", { days })}
                labels={{ high: sheet("impacts.high"), medium: sheet("impacts.medium"), low: sheet("impacts.low") }}
                countLabel={(value) => t("keptCount", { count: value })}
                partText={valueText}
                rows={stats.impact.map(({ axis, high, medium, low }) => {
                  const name = names.get(axis);
                  const label = name ?? axis;
                  return {
                    label,
                    high,
                    medium,
                    low,
                    // The selection has no filter for an axis that left the pack.
                    link: name === undefined ? undefined : {
                      href: selectionPath({ axis }),
                      label: t("impactLink", { label, count: high + medium + low, high, medium, low }),
                    },
                  };
                })}
              />
            </section>
            <section data-chart="tags" className="min-w-0">
              <Heading>{t("tagsTitle")}</Heading>
              {top.length > 0 ? (
                <>
                  <BarChart
                    orientation="horizontal"
                    title={t("tagsChart", { days })}
                    valueText={valueText}
                    bars={top.map(({ tag, count: value }) => ({
                      label: tagLabel(tag),
                      srLabel: tag,
                      value,
                      link: { href: selectionPath({ tag }), label: t("tagLink", { tag, count: value }) },
                    }))}
                  />
                  <p className="mt-1 mb-0 text-xs text-muted">
                    {total > top.length ? `${t("tagsTop", { shown: top.length, total })} ` : null}
                    {t("tagsNote")}
                  </p>
                </>
              ) : (
                <p className="m-0 text-[0.9375rem] text-muted">{t("tagsNone")}</p>
              )}
            </section>
          </div>
        </>
      )}
    </section>
  );
}
