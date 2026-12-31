import { getTranslations } from "next-intl/server";
import { formatDate, localized } from "@/inbox/format";
import type { PackConfig } from "@/packs/schema";
import { hasDayLabel, shortDay } from "@/public/chart-labels";
import { MIN_DAYS_OF_DATA, type PackStats, type PackStatsPart } from "@/stats/queries";
import { RISING_MIN_DAYS } from "@/stats/rising";
import { BarChart } from "./charts/bar-chart";
import { FunnelChart } from "./charts/funnel-chart";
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

export async function RisingBlock({ locale, stats, heading }: Omit<ChartProps<"rising">, "days">) {
  const t = await getTranslations({ locale, namespace: "Charts" });
  return (
    <section data-chart="rising">
      <Heading level={heading}>{t("risingTitle")}</Heading>
      <p className="mt-0 mb-2 text-sm text-muted">{t("risingIntro")}</p>
      {stats.risingReady ? (
        <RisingList
          terms={stats.rising}
          countLabel={(term) => t("risingCount", { current: term.current, previous: term.previous })}
          emptyText={t("risingEmpty")}
        />
      ) : (
        <NotEnoughData text={t("notEnough", { days: RISING_MIN_DAYS })} />
      )}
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
