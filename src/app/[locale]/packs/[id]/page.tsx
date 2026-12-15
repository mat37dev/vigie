import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache, Suspense } from "react";
import { publicArticlesPath } from "@/articles/paths";
import { LastPageLink, Pagination } from "@/components/pagination";
import { PublicHeader } from "@/components/public-header";
import { PublicItemRow } from "@/components/public-item-row";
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
import { getDb } from "@/db/client";
import { publicDigestsPath } from "@/digests/paths";
import { formatDate, localized } from "@/inbox/format";
import { firstValue, parsePage } from "@/inbox/params";
import { periodStart, RETAINED_PERIODS, SOURCE_LANGS } from "@/retained/params";
import { listRetainedTags } from "@/retained/queries";
import { CRITERIA } from "@/sheets/fields";
import { keptLabel } from "@/public/members";
import { publicMetadata } from "@/public/metadata";
import {
  hasPublicFilters,
  parsePackId,
  parsePublicFilters,
  publicCalendarPath,
  publicFeedPath,
  publicItemPath,
  publicMethodPath,
  publicPackPath,
  type PublicFilters,
  type PublicPackView,
} from "@/public/params";
import { getPublicPack, listPublicItems, PUBLIC_PAGE_SIZE } from "@/public/queries";

type Props = {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

type Query = Record<string, string | string[] | undefined>;

const filterLabel = "flex min-w-44 max-w-xs flex-1 flex-col gap-1 text-sm font-bold";
const axisChip =
  "inline-flex min-h-9 items-center rounded-full border border-line-strong px-3 text-sm text-ink no-underline hover:bg-hover aria-[current=true]:border-ink aria-[current=true]:bg-ink aria-[current=true]:font-bold aria-[current=true]:text-paper";

// The metadata and the page read the same pack: one query per request.
const loadPack = cache(async (id: string) => {
  const packId = parsePackId(id);
  return packId === null ? null : getPublicPack(getDb(), packId);
});

/** The view an address asks for: its known filters and its page. */
function viewOf(query: Query, axes: readonly string[]): { filters: PublicFilters; page: number } {
  return { filters: parsePublicFilters(query, axes), page: parsePage(firstValue(query.page)) };
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { locale, id } = await params;
  const pack = await loadPack(id);
  if (!pack) {
    notFound();
  }
  const { filters, page } = viewOf(await searchParams, pack.config.axes.map((axis) => axis.id));
  const t = await getTranslations({ locale, namespace: "PublicPack" });
  const feed = await getTranslations({ locale, namespace: "PublicFeed" });
  return publicMetadata({
    locale,
    // A filtered view is an address of its own, so a shared filter keeps it; unknown values are left out.
    pathFor: (target) => publicPackPath(target, pack.id, { ...filters, page }),
    title: t("metaTitle", { name: localized(pack.config.name, locale) }),
    description: localized(pack.config.description, locale),
    type: "website",
    feed: { path: publicFeedPath(locale, pack.id), title: feed("feedName", { name: localized(pack.config.name, locale) }) },
  });
}

/**
 * The public page of a pack: its retained items with what their sheet says, readable without an account. The
 * header needs no data and is part of the static shell; the list reads the database at request time, so a
 * kept, edited or returned item shows at once, without a cache to invalidate.
 */
export default async function PublicPackPage({ params, searchParams }: Props) {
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
  const pack = await loadPack(id);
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
  const db = getDb();

  const axes = pack.config.axes.map((axis) => ({ id: axis.id, name: localized(axis.name, locale) }));
  const { filters, page } = viewOf(query, axes.map((axis) => axis.id));
  const [{ items, total, packTotal }, tags] = await Promise.all([
    listPublicItems(db, {
      packId: pack.id,
      page,
      axis: filters.axis,
      tag: filters.tag,
      lang: filters.lang,
      since: periodStart(filters.period, new Date()),
    }),
    listRetainedTags(db, pack.id),
  ]);

  const lastPage = Math.max(1, Math.ceil(total / PUBLIC_PAGE_SIZE));
  const pathOf = (view: PublicPackView) => publicPackPath(locale, pack.id, view);
  const filtered = hasPublicFilters(filters);
  const axisNames = new Map(axes.map((axis) => [axis.id, axis.name]));
  // A tag typed in the address may be used by no sheet: it is still offered, so the select shows it.
  const tagChoices = filters.tag && !tags.includes(filters.tag) ? [filters.tag, ...tags].sort() : tags;
  const periodNames = { all: t("periods.all"), "7d": t("periods.7d"), "30d": t("periods.30d") };

  const active: Array<{ key: keyof PublicFilters; name: string; value: string }> = [];
  if (filters.axis) active.push({ key: "axis", name: t("axis"), value: axisNames.get(filters.axis) ?? filters.axis });
  if (filters.tag) active.push({ key: "tag", name: t("tag"), value: filters.tag });
  if (filters.lang) active.push({ key: "lang", name: t("lang"), value: sheet(`langs.${filters.lang}`) });
  if (filters.period) active.push({ key: "period", name: t("period"), value: periodNames[filters.period] });

  return (
    <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
      <div className="mb-6">
        <h1 className={pageTitle}>{localized(pack.config.name, locale)}</h1>
        <p className="mt-2 mb-0 max-w-lede text-[1.0625rem] leading-normal">{localized(pack.config.description, locale)}</p>
        {pack.archivedAt ? (
          <p role="note" className="mt-3 mb-0 max-w-lede border-l-4 border-line bg-surface px-3.5 py-2.5">
            {t("archived")}
          </p>
        ) : null}
        <ul className="mt-2 mb-0 flex list-none flex-col gap-1 p-0 text-[0.9375rem]">
          <li>
            <Link href={publicMethodPath(locale, pack.id)}>{t("methodLink")}</Link>
          </li>
          <li>
            <Link href={publicCalendarPath(locale, pack.id)}>{t("calendarLink")}</Link>
          </li>
          <li>
            <Link href={publicDigestsPath(locale, pack.id)}>{t("digestsLink")}</Link>
          </li>
          <li>
            <Link href={publicArticlesPath(locale, pack.id)}>{t("articlesLink")}</Link>
          </li>
          <li>
            {/* A file for feed readers, not a page: a plain link, not a client-side navigation. */}
            <a href={publicFeedPath(locale, pack.id)} type="application/rss+xml" data-feed-link>
              {feed("feedLink")}
            </a>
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
                  {[undefined, ...[...RETAINED_PERIODS].reverse()].map((period, index) => (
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
                          className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-line-strong bg-surface px-3 text-sm text-ink no-underline hover:bg-hover"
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
