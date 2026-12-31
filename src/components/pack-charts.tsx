import { getTranslations } from "next-intl/server";
import { formatDate, localized } from "@/inbox/format";
import type { PackConfig } from "@/packs/schema";
import { shortDay } from "@/public/chart-labels";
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
  const first = stats.daily[0]?.day;
  const last = stats.daily.at(-1)?.day;
  // Over a month, every bar keeps its value but only one label in five is written.
  const every = stats.daily.length > 10 ? 5 : 1;
  return (
    <section data-chart="daily">
      <Heading level={heading}>{t("dailyTitle")}</Heading>
      {enough(stats) && first && last ? (
        <BarChart
          orientation="vertical"
          title={t("dailyChart", { from: formatDate(new Date(`${first}T12:00:00Z`), locale), to: formatDate(new Date(`${last}T12:00:00Z`), locale) })}
          bars={stats.daily.map((day, index) => ({
            label: index % every === 0 || index === stats.daily.length - 1 ? shortDay(day.day, locale) : "",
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

export async function AxesBlock({ locale, stats, days, config, heading }: ChartProps<"byAxis"> & { config: PackConfig }) {
  const t = await getTranslations({ locale, namespace: "Charts" });
  const names = new Map(config.axes.map((axis) => [axis.id, localized(axis.name, locale)]));
  return (
    <section data-chart="axes">
      <Heading level={heading}>{t("axesTitle")}</Heading>
      {enough(stats) ? (
        <BarChart
          orientation="horizontal"
          title={t("axesChart", { days })}
          bars={stats.byAxis.map((entry) => ({ label: names.get(entry.axis) ?? entry.axis, value: entry.count }))}
        />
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
        />
      ) : (
        <NotEnoughData text={t("notEnough", { days: MIN_DAYS_OF_DATA })} />
      )}
    </section>
  );
}
