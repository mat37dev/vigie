import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache, Suspense } from "react";
import { PackTabs } from "@/components/pack-tabs";
import { PublicHeader } from "@/components/public-header";
import { PublicSourceList, type PublicSourceEntry } from "@/components/public-source-list";
import { ReadjustmentList } from "@/components/readjustment-list";
import { pageFrame, pageTitle, sectionLabel } from "@/components/ui";
import { getDb } from "@/db/client";
import { formatDate, localized } from "@/inbox/format";
import { publicMetadata } from "@/public/metadata";
import { axisKeywords, formatDay, formatRate, groupPublicSources, readjustmentEntries } from "@/public/method";
import { parsePackId, publicCalendarPath, publicDecisionPath, publicMethodPath, publicSelectionPath } from "@/public/params";
import { getPublicPack, listPublicSources, type PublicSource } from "@/public/queries";
import { getReadjustmentLog } from "@/sources/readjustment-log";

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
  const t = await getTranslations({ locale, namespace: "PublicMethod" });
  const name = localized(pack.config.name, locale);
  return publicMetadata({
    locale,
    pathFor: (target) => publicMethodPath(target, pack.id),
    title: t("metaTitle", { name }),
    description: t("metaDescription", { name }),
    type: "website",
  });
}

/**
 * How a pack is built, readable without an account: its question, its axes and its sources, with the share of
 * each source's items that members kept, then the log of what changed in the sources and why. Like the other
 * public pages, the header is static and the pack is read at request time, so a new decision moves the rates at once.
 */
export default async function PublicMethodPage({ params }: Props) {
  const locale = await getLocale();

  return (
    <>
      <PublicHeader locale={locale} current="packs" />
      <Suspense fallback={<main className={`${pageFrame} flex-1`} />}>
        <MethodContent params={params} />
      </Suspense>
    </>
  );
}

async function MethodContent({ params }: Props) {
  const { locale, id } = await params;
  const pack = await loadPack(id);
  if (!pack) {
    notFound();
  }
  const t = await getTranslations({ locale, namespace: "PublicMethod" });
  const sheet = await getTranslations({ locale, namespace: "Sheet" });
  const name = localized(pack.config.name, locale);
  const [sources, log] = await Promise.all([listPublicSources(getDb(), pack.id), getReadjustmentLog(getDb(), pack)]);
  const { categories, removed } = groupPublicSources(sources);
  const sourceCount = categories.reduce((total, group) => total + group.sources.length, 0);

  // What a source shows: the facts that say what it is, then what was kept of it. Never its owner or errors.
  const entryOf = (source: PublicSource, extra: string[] = []): PublicSourceEntry => {
    const rate = source.sorted === 0 ? null : source.retained / source.sorted;
    return {
      id: source.id,
      name: source.manual ? t("manual") : source.name,
      // The items added by hand each have their own language, and nobody pushes or pulls them.
      details: source.manual
        ? [t("manualDetail"), ...extra]
        : [sheet(`langs.${source.lang}`), t(`methods.${source.method}`), ...extra],
      rate,
      rateLabel: formatRate(rate, locale),
      countsLabel:
        source.sorted === 0 ? t("nothingSorted") : t("counts", { retained: source.retained, sorted: source.sorted }),
    };
  };

  return (
    <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
      <PackTabs locale={locale} pack={pack} current="method" />
      <h1 className={pageTitle}>{t("title")}</h1>
      <p className="mt-2 mb-0 max-w-lede text-[1.0625rem] leading-normal">{t("intro", { name })}</p>
      <p className="mt-2 mb-10 text-[0.9375rem]">
        <Link href={publicCalendarPath(locale, pack.id)}>{t("calendarLink")}</Link>
      </p>

      <section aria-labelledby="method-question" className="mb-8 max-w-measure">
        <h2 id="method-question" className={sectionLabel}>
          {t("question")}
        </h2>
        <p className="m-0 text-[1.1875rem] leading-normal">{localized(pack.config.description, locale)}</p>
        <p data-decision-state className="mt-3 mb-0 text-[0.9375rem]">
          {pack.config.decision ? (
            <Link href={publicDecisionPath(locale, pack.id)}>{t(`decision.${pack.config.decision.status}`)}</Link>
          ) : (
            t("decision.pending")
          )}
        </p>
      </section>

      <section aria-labelledby="method-axes" className="mb-12 max-w-measure">
        <h2 id="method-axes" className={sectionLabel}>
          {t("axes")}
        </h2>
        <p className="mt-0 mb-3 text-[0.9375rem] text-muted">{t("axesIntro")}</p>
        <ul className="m-0 list-none border-t border-line p-0">
          {pack.config.axes.map((axis) => {
            const keywords = axisKeywords(axis.keywords, locale);
            return (
              <li key={axis.id} data-axis={axis.id} className="border-b border-line py-3">
                <h3 className="m-0 font-sans text-base font-bold tracking-normal">
                  <Link href={publicSelectionPath(locale, pack.id, { axis: axis.id })}>{localized(axis.name, locale)}</Link>
                </h3>
                <p className="m-0 text-sm text-muted">
                  {t("keywords", { count: keywords.count })}
                  {keywords.examples.length > 0 ? (
                    <>
                      {t("keywordsSeparator")}
                      <span className="text-ink">{keywords.examples.join(", ")}</span>
                      {keywords.more > 0 ? t("keywordsMore", { count: keywords.more }) : null}
                    </>
                  ) : null}
                </p>
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-labelledby="method-sources" className="mb-12 max-w-measure">
        <h2 id="method-sources" className="mt-0 mb-2 text-[2rem]">
          {t("sources")}
        </h2>
        <p className="mt-0 mb-1.5 text-[0.9375rem] text-muted tabular-nums">
          {t("sourceCount", { sources: sourceCount, categories: categories.length })}
        </p>
        {pack.config.readjusted ? (
          <p data-readjusted className="mt-0 mb-1.5 text-[0.9375rem]">
            {t("readjusted", { date: formatDay(pack.config.readjusted, locale) })}
          </p>
        ) : null}
        <p className="mt-0 mb-1.5 text-[0.9375rem]">{t("rateHelp")}</p>
        <p className="mt-0 mb-8 text-[0.9375rem]">{t("methodHelp")}</p>

        {categories.length === 0 ? <p className="font-bold">{t("noSources")}</p> : null}
        {categories.map(({ category, sources }) => (
          <section key={category} aria-labelledby={`category-${category}`} data-category={category} className="mb-8">
            <h3 id={`category-${category}`} className="mt-0 mb-2 flex items-baseline gap-2.5 text-[1.5rem]">
              {t(`categories.${category}`)}
              <span className="font-sans text-sm font-normal tracking-normal text-muted tabular-nums">
                {t("categoryCount", { count: sources.length })}
              </span>
            </h3>
            <PublicSourceList sources={sources.map((source) => entryOf(source))} />
          </section>
        ))}
      </section>

      <section aria-labelledby="method-readjustments" data-readjustments className="mb-12 max-w-measure">
        <h2 id="method-readjustments" className="mt-0 mb-2 text-[2rem]">
          {t("readjustments")}
        </h2>
        {log.length === 0 ? (
          <p className="m-0 text-[0.9375rem] text-muted">{t("noReadjustments")}</p>
        ) : (
          <>
            <p className="mt-0 mb-4 text-[0.9375rem]">{t("readjustmentsIntro")}</p>
            <ReadjustmentList entries={readjustmentEntries(log, locale, t)} />
          </>
        )}
      </section>

      {removed.length > 0 ? (
        <section aria-labelledby="method-removed" data-removed className="max-w-measure">
          <h2 id="method-removed" className={sectionLabel}>
            {t("removed")}
          </h2>
          <p className="mt-0 mb-3 text-[0.9375rem] text-muted">{t("removedIntro")}</p>
          <PublicSourceList
            sources={removed.map((source) =>
              entryOf(source, [
                t(`categories.${source.category}`),
                // Removed sources always have a date; the check only narrows the type.
                ...(source.removedAt ? [t("removedOn", { date: formatDate(source.removedAt, locale) })] : []),
              ]),
            )}
          />
        </section>
      ) : null}
    </main>
  );
}
