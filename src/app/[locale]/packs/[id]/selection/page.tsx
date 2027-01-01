import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PackTabs } from "@/components/pack-tabs";
import { LastPageLink, Pagination } from "@/components/pagination";
import { PublicHeader } from "@/components/public-header";
import { PublicItemRow } from "@/components/public-item-row";
import { SearchForm } from "@/components/search-form";
import {
  button,
  pageFrame,
  pageTitle,
  sectionLabel,
  textInput,
  toggleDivider,
  toggleGroup,
  toggleLink,
} from "@/components/ui";
import { formatDate, localized } from "@/inbox/format";
import { firstValue, parsePage } from "@/inbox/params";
import { SOURCE_LANGS } from "@/retained/params";
import { CRITERIA } from "@/sheets/fields";
import { keptLabel } from "@/public/members";
import { packFeedLinks } from "@/public/feed-links";
import { publicMetadata } from "@/public/metadata";
import {
  hasPublicFilters,
  parsePublicFilters,
  PUBLIC_PERIODS,
  publicFeedPath,
  publicItemPath,
  publicSelectionPath,
  type PublicFilters,
  type PublicPackView,
} from "@/public/params";
import { PUBLIC_PAGE_SIZE } from "@/public/queries";
import { requestPack, requestSelection } from "@/public/request";

type Props = {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

type Query = Record<string, string | string[] | undefined>;

const filterLabel = "flex min-w-44 max-w-xs flex-1 flex-col gap-1 text-sm font-bold";
const axisChip =
  "inline-flex min-h-9 items-center rounded-full border border-line-strong px-3 text-sm text-ink no-underline hover:bg-hover aria-[current=true]:border-ink aria-[current=true]:bg-ink aria-[current=true]:font-bold aria-[current=true]:text-paper";

/** The view an address asks for: its known filters and its page. */
function viewOf(query: Query, axes: readonly string[]): { filters: PublicFilters; page: number } {
  return { filters: parsePublicFilters(query, axes), page: parsePage(firstValue(query.page)) };
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { locale, id } = await params;
  const pack = await requestPack(id);
  if (!pack) {
    notFound();
  }
  const { filters, page } = viewOf(await searchParams, pack.config.axes.map((axis) => axis.id));
  const t = await getTranslations({ locale, namespace: "PublicPack" });
  return publicMetadata({
    locale,
    // A filtered view is an address of its own, so a shared filter keeps it; unknown values are left out.
    pathFor: (target) => publicSelectionPath(target, pack.id, { ...filters, page }),
    title: t("selectionMetaTitle", { name: localized(pack.config.name, locale) }),
    description: localized(pack.config.description, locale),
    type: "website",
    // Anyone can make up the text of a search, and an address with it.
    index: filters.q === undefined,
    feeds: await packFeedLinks(locale, pack, filters.axis),
  });
}

/**
 * The selection of a pack: its retained items with what their sheet says, readable without an account. The
 * header needs no data and is part of the static shell; the list comes from the cache of the public
 * pages, which every change of a member expires: a kept, edited or returned item shows at the next visit.
 */
export default async function PublicSelectionPage({ params, searchParams }: Props) {
  const locale = await getLocale();

  return (
    <>
      <PublicHeader locale={locale} current="packs" />
      <Suspense fallback={<main className={`${pageFrame} flex-1`} />}>
        <PackContent params={params} searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function PackContent({ params, searchParams }: Props) {
  const { locale, id } = await params;
  const pack = await requestPack(id);
  if (!pack) {
    notFound();
  }
  const query = await searchParams;
  const t = await getTranslations({ locale, namespace: "PublicPack" });
  const pub = await getTranslations({ locale, namespace: "Public" });
  const sheet = await getTranslations({ locale, namespace: "Sheet" });
  const feed = await getTranslations({ locale, namespace: "PublicFeed" });
  const formats = await getTranslations({ locale, namespace: "Formats" });
  const kept = await getTranslations({ locale, namespace: "PublicItem" });

  const axes = pack.config.axes.map((axis) => ({ id: axis.id, name: localized(axis.name, locale) }));
  const { filters, page } = viewOf(query, axes.map((axis) => axis.id));
  const { items, total, packTotal, tags } = await requestSelection(pack.id, filters, page);

  const lastPage = Math.max(1, Math.ceil(total / PUBLIC_PAGE_SIZE));
  const pathOf = (view: PublicPackView) => publicSelectionPath(locale, pack.id, view);
  const filtered = hasPublicFilters(filters);
  const axisNames = new Map(axes.map((axis) => [axis.id, axis.name]));
  // A tag typed in the address may be used by no sheet: it is still offered, so the select shows it.
  const tagChoices = filters.tag && !tags.includes(filters.tag) ? [filters.tag, ...tags].sort() : tags;
  const periodNames = { all: t("periods.all"), "7d": t("periods.7d"), "30d": t("periods.30d"), "90d": t("periods.90d") };

  const active: Array<{ key: keyof PublicFilters; name: string; value: string }> = [];
  if (filters.axis) active.push({ key: "axis", name: t("axis"), value: axisNames.get(filters.axis) ?? filters.axis });
  if (filters.tag) active.push({ key: "tag", name: t("tag"), value: filters.tag });
  if (filters.lang) active.push({ key: "lang", name: t("lang"), value: sheet(`langs.${filters.lang}`) });
  if (filters.period) active.push({ key: "period", name: t("period"), value: periodNames[filters.period] });
  if (filters.q) active.push({ key: "q", name: t("searchFilter"), value: filters.q });

  return (
    <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
      <PackTabs locale={locale} pack={pack} current="selection" />
      <div className="mb-6">
        <h1 className={pageTitle}>{t("selectionTitle")}</h1>
        <p className="mt-2 mb-0 max-w-lede text-[1.0625rem] leading-normal">{t("selectionIntro")}</p>
        {pack.archivedAt ? (
          <p role="note" className="mt-3 mb-0 max-w-lede border-l-4 border-line bg-surface px-3.5 py-2.5">
            {t("archived")}
          </p>
        ) : null}
        <ul className="mt-2 mb-0 flex list-none flex-col gap-1 p-0 text-[0.9375rem]">
          <li>
            {/* A file for feed readers, not a page: a plain link, not a client-side navigation. */}
            <a href={publicFeedPath(locale, pack.id)} type="application/rss+xml" data-feed-link>
              {feed("feedLink")}
            </a>
          </li>
          <li data-axis-feeds className="flex flex-wrap gap-x-3">
            <span className="text-muted">{feed("axisFeeds")}</span>
            {axes.map((axis) => (
              <a
                key={axis.id}
                href={publicFeedPath(locale, pack.id, axis.id)}
                type="application/rss+xml"
                // The filters below have the same words: read alone, each link says it is a feed.
                aria-label={feed("axisFeedName", { name: localized(pack.config.name, locale), axis: axis.name })}
              >
                {axis.name}
              </a>
            ))}
          </li>
        </ul>
      </div>

      <nav aria-labelledby="pack-axes" className="mb-6">
        <h2 id="pack-axes" className={sectionLabel}>
          {t("axes")}
        </h2>
        <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
          {[undefined, ...axes].map((axis) => (
            <li key={axis?.id ?? "all"}>
              <Link
                href={pathOf({ ...filters, axis: axis?.id })}
                aria-current={filters.axis === axis?.id ? "true" : undefined}
                className={axisChip}
              >
                {axis ? axis.name : t("anyAxis")}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      {packTotal === 0 ? (
        <p className="max-w-measure font-bold">{t("emptyPack")}</p>
      ) : (
        <>
          <section aria-label={t("filters")} className="mb-2 border-t border-line pt-5">
            <SearchForm
              // A link that changes the search keeps this page: the key gives the field its new text.
              key={filters.q ?? ""}
              action={pathOf({})}
              hidden={{ ...filters, q: undefined }}
              value={filters.q}
              labels={{ label: t("search"), submit: t("searchSubmit") }}
            />
            <div className="mb-3 flex flex-wrap items-center gap-x-6 gap-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <span id="filter-lang" className="text-sm font-bold">
                  {t("lang")}
                </span>
                <nav className={toggleGroup} aria-labelledby="filter-lang">
                  {[undefined, ...SOURCE_LANGS].map((lang, index) => (
                    <Link
                      key={lang ?? "all"}
                      href={pathOf({ ...filters, lang })}
                      aria-current={filters.lang === lang ? "true" : undefined}
                      className={index === 0 ? toggleLink : `${toggleLink} ${toggleDivider}`}
                    >
                      {lang ? sheet(`langs.${lang}`) : t("anyLang")}
                    </Link>
                  ))}
                </nav>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span id="filter-period" className="text-sm font-bold">
                  {t("period")}
                </span>
                <nav className={toggleGroup} aria-labelledby="filter-period">
                  {[undefined, ...[...PUBLIC_PERIODS].reverse()].map((period, index) => (
                    <Link
                      key={period ?? "all"}
                      href={pathOf({ ...filters, period })}
                      aria-current={filters.period === period ? "true" : undefined}
                      className={index === 0 ? toggleLink : `${toggleLink} ${toggleDivider}`}
                    >
                      {periodNames[period ?? "all"]}
                    </Link>
                  ))}
                </nav>
              </div>
            </div>
            {tagChoices.length > 0 ? (
              <form method="get" action={pathOf({})} className="mb-3 flex flex-wrap items-end gap-3">
                {filters.axis ? <input type="hidden" name="axis" value={filters.axis} /> : null}
                <label className={filterLabel}>
                  {t("tag")}
                  <select name="tag" defaultValue={filters.tag ?? ""} className={textInput}>
                    <option value="">{t("anyTag")}</option>
                    {tagChoices.map((tag) => (
                      <option key={tag} value={tag}>
                        {tag}
                      </option>
                    ))}
                  </select>
                </label>
                {filters.lang ? <input type="hidden" name="lang" value={filters.lang} /> : null}
                {filters.period ? <input type="hidden" name="period" value={filters.period} /> : null}
                {filters.q ? <input type="hidden" name="q" value={filters.q} /> : null}
                <button type="submit" className={button}>
                  {t("apply")}
                </button>
              </form>
            ) : null}

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[0.9375rem]">
              <p className="m-0 text-muted tabular-nums">
                {filtered ? t("countFiltered", { count: total, total: packTotal }) : t("count", { count: packTotal })}
              </p>
              {active.length > 0 ? (
                <>
                  <span className="text-muted">{t("activeFilters")}</span>
                  <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
                    {active.map((filter) => (
                      <li key={filter.key}>
                        <Link
                          href={pathOf({ ...filters, [filter.key]: undefined })}
                          aria-label={t("removeFilter", { name: filter.name, value: filter.value })}
                          className="inline-flex min-h-8 items-center gap-1.5 rounded-2xl border border-line-strong bg-surface px-3 py-1 text-sm wrap-anywhere text-ink no-underline hover:bg-hover"
                        >
                          {t("filterChip", { name: filter.name, value: filter.value })}
                          <span aria-hidden="true">×</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                  <Link href={pathOf({})} className="text-sm">
                    {t("clearFilters")}
                  </Link>
                </>
              ) : null}
            </div>
          </section>

          {items.length > 0 ? (
            <ul className="m-0 list-none p-0">
              {items.map((item) => {
                return (
                  <PublicItemRow
                    key={item.id}
                    title={item.title}
                    link={{ href: publicItemPath(locale, item.id) }}
                    sourceName={item.sourceName}
                    format={{ kind: item.format, label: formats(item.format) }}
                    dateLabel={formatDate(item.publishedAt ?? item.collectedAt, locale)}
                    keptLabel={keptLabel(kept, item, (date) => formatDate(date, locale))}
                    summary={item.summary}
                    summaryLang={item.summaryLang}
                    langBadge={
                      item.summaryLang === locale
                        ? undefined
                        : { code: item.summaryLang.toUpperCase(), label: pub(`summaryLang.${item.summaryLang}`) }
                    }
                    scoreLabel={pub("score", { score: item.score, total: CRITERIA.length })}
                    impact={item.impact}
                    impactLabel={pub("impact", { impact: sheet(`impacts.${item.impact}`) })}
                    axis={{ name: axisNames.get(item.axis) ?? item.axis, href: pathOf({ axis: item.axis }) }}
                    tags={item.tags.map((tag) => ({ name: tag, href: pathOf({ tag }) }))}
                    tagsLabel={pub("tags")}
                  />
                );
              })}
            </ul>
          ) : total > 0 ? (
            <LastPageLink locale={locale} href={pathOf({ ...filters, page: lastPage })} />
          ) : filters.q ? (
            <div data-empty-search>
              <p className="mb-1 font-bold wrap-anywhere">{t("emptySearch", { q: filters.q })}</p>
              <p className="mt-0 max-w-measure">
                {t("emptySearchHint")}{" "}
                {active.length > 1 ? (
                  <Link href={pathOf({ q: filters.q })}>{t("searchEverything")}</Link>
                ) : (
                  <Link href={pathOf({})}>{t("clearSearch")}</Link>
                )}
              </p>
            </div>
          ) : (
            <p>
              {t("emptyFilters")} <Link href={pathOf({})}>{t("clearFilters")}</Link>
            </p>
          )}

          <Pagination
            locale={locale}
            page={page}
            lastPage={lastPage}
            pathFor={(target) => pathOf({ ...filters, page: target })}
          />
        </>
      )}
    </main>
  );
}
