import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/auth/session";
import { LastPageLink, Pagination } from "@/components/pagination";
import { SearchForm } from "@/components/search-form";
import { RetainedRow } from "@/components/retained-row";
import {
  button,
  pageFrame,
  pageTitle,
  tab,
  textButton,
  textInput,
  toggleDivider,
  toggleGroup,
  toggleLink,
} from "@/components/ui";
import { getDb } from "@/db/client";
import { formatDate, localized } from "@/inbox/format";
import { firstValue, inboxPath, parsePage, pickPack } from "@/inbox/params";
import { listOwnedPackIds, listPacks } from "@/inbox/queries";
import {
  hasFilters,
  parseRetainedFilters,
  periodStart,
  RETAINED_PERIODS,
  REVIEW_FILTERS,
  type RetainedFilters,
  type RetainedView,
  receivedQuery,
  retainedPath,
  SOURCE_LANGS,
} from "@/retained/params";
import { reportPath } from "@/report/paths";
import { listMembers, listRetained, listRetainedTags, RETAINED_PAGE_SIZE } from "@/retained/queries";
import { CRITERIA } from "@/sheets/fields";
import { sheetPath } from "@/sheets/paths";
import { returnToInbox } from "../inbox/actions";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const filterLabel = "flex min-w-44 flex-1 flex-col gap-1 text-sm font-bold";

export async function generateMetadata({ params }: Pick<Props, "params">): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Retained" });
  return { title: t("title") };
}

/**
 * The retained items of a pack with what their sheet says, the decision most recently made first. The
 * filters live in the address, so a view can be shared and the sheet page can come back to it.
 */
export default async function RetainedPage({ params, searchParams }: Props) {
  const { locale } = await params;
  const query = await searchParams;
  // Read the session before touching the database: the page is rendered at request time only.
  const user = await requireUser(locale);
  const t = await getTranslations({ locale, namespace: "Retained" });
  const sheet = await getTranslations({ locale, namespace: "Sheet" });
  const formats = await getTranslations({ locale, namespace: "Formats" });
  const report = await getTranslations({ locale, namespace: "Report" });
  const db = getDb();

  const packs = await listPacks(db);
  // Same choice of pack as the inbox: the requested one, else the first where the member owns a source.
  const requested = firstValue(query.pack);
  const requestedKnown = packs.some((candidate) => candidate.id === requested);
  const owned = requestedKnown ? new Set<string>() : await listOwnedPackIds(db, user.handle);
  const pack = pickPack(packs, requested, owned);

  if (!pack) {
    return (
      <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
        <h1 className={pageTitle}>{t("title")}</h1>
        <p>{t("noPacks")}</p>
      </main>
    );
  }

  const [members, tags] = await Promise.all([listMembers(db), listRetainedTags(db, pack.id)]);
  const axes = pack.config.axes.map((axis) => ({ id: axis.id, name: localized(axis.name, locale) }));
  const filters = parseRetainedFilters(query, {
    axes: axes.map((axis) => axis.id),
    authors: members.map((member) => member.handle),
  });
  const page = parsePage(firstValue(query.page));

  // A filter form sends its empty fields too, and an address may hold an unknown value: send the address of
  // the view actually shown, so each view has a single address.
  const canonical = retainedPath(locale, { pack: requestedKnown ? pack.id : undefined, ...filters, page });
  if (canonical !== `/${locale}/app/retained${receivedQuery(query)}`) {
    redirect(canonical);
  }

  const { items, total, packTotal } = await listRetained(db, {
    packId: pack.id,
    page,
    axis: filters.axis,
    tag: filters.tag,
    lang: filters.lang,
    authorHandle: filters.author,
    since: periodStart(filters.period, new Date()),
    toReviewBy: filters.review === "todo" ? user.id : undefined,
    search: filters.q,
  });
  const lastPage = Math.max(1, Math.ceil(total / RETAINED_PAGE_SIZE));
  const view: RetainedView = { pack: pack.id, ...filters };
  // The sheet page and "Put back in the inbox" come back to this exact view.
  const here = retainedPath(locale, { ...view, page });
  const filtered = hasFilters(filters);
  const axisNames = new Map(axes.map((axis) => [axis.id, axis.name]));
  const memberNames = new Map(members.map((member) => [member.handle.toLowerCase(), member.name]));
  // A tag typed in the address may be used by no sheet: it is still offered, so the select shows it.
  const tagChoices = filters.tag && !tags.includes(filters.tag) ? [filters.tag, ...tags].sort() : tags;
  const periodNames = { all: t("periods.all"), "7d": t("periods.7d"), "30d": t("periods.30d") };

  /** The view with one filter removed. */
  const without = (key: keyof RetainedFilters) => retainedPath(locale, { ...view, [key]: undefined });
  const active: Array<{ key: keyof RetainedFilters; name: string; value: string }> = [];
  if (filters.axis) active.push({ key: "axis", name: t("axis"), value: axisNames.get(filters.axis) ?? filters.axis });
  if (filters.tag) active.push({ key: "tag", name: t("tag"), value: filters.tag });
  if (filters.lang) active.push({ key: "lang", name: t("lang"), value: sheet(`langs.${filters.lang}`) });
  if (filters.author) {
    active.push({ key: "author", name: t("author"), value: memberNames.get(filters.author) ?? filters.author });
  }
  if (filters.period) active.push({ key: "period", name: t("period"), value: periodNames[filters.period] });
  if (filters.review) active.push({ key: "review", name: t("review"), value: t("toReview") });

  /** The badge of a row whose sheet waits for a review. */
  const reviewLabel = (review: (typeof items)[number]["review"]) =>
    review === null
      ? undefined
      : review.requestedBy === user.id
        ? t("reviewRequestedByYou")
        : review.requesterName === null
          ? t("reviewRequestedUnknown")
          : t("reviewRequestedBy", { name: review.requesterName });

  return (
    <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
      <div className="mb-5 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h1 className={pageTitle}>{t("title")}</h1>
        <p className="m-0 text-muted tabular-nums">
          {filtered ? t("countFiltered", { count: total, total: packTotal }) : t("count", { count: packTotal })}
        </p>
      </div>
      <p className="mt-0 mb-5">
        <Link href={reportPath(locale, { pack: pack.id })}>{report("link")}</Link>
      </p>

      <nav className="mb-4 flex flex-wrap gap-x-7 border-b border-line" aria-label={t("packs")}>
        {packs.map((candidate) => (
          <Link
            key={candidate.id}
            // The axes belong to a pack, so the axis filter is left behind; the other filters follow.
            href={retainedPath(locale, { ...filters, axis: undefined, pack: candidate.id })}
            aria-current={candidate.id === pack.id ? "page" : undefined}
            className={tab}
          >
            {localized(candidate.config.name, locale)}
          </Link>
        ))}
      </nav>

      {packTotal === 0 ? (
        <div className="max-w-measure">
          <p className="mb-1 font-bold">{t("emptyPack")}</p>
          <p className="mt-0">
            {t("emptyPackHint")} <Link href={inboxPath(locale, { pack: pack.id })}>{t("openInbox")}</Link>
          </p>
        </div>
      ) : (
        <>
          <section aria-label={t("filters")} className="mb-2">
            <SearchForm
              action={`/${locale}/app/retained`}
              hidden={{ pack: pack.id, ...filters, q: undefined }}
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
                      href={retainedPath(locale, { ...view, lang })}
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
                      href={retainedPath(locale, { ...view, period })}
                      aria-current={filters.period === period ? "true" : undefined}
                      className={index === 0 ? toggleLink : `${toggleLink} ${toggleDivider}`}
                    >
                      {periodNames[period ?? "all"]}
                    </Link>
                  ))}
                </nav>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span id="filter-review" className="text-sm font-bold">
                  {t("review")}
                </span>
                <nav className={toggleGroup} aria-labelledby="filter-review">
                  {[undefined, ...REVIEW_FILTERS].map((review, index) => (
                    <Link
                      key={review ?? "all"}
                      href={retainedPath(locale, { ...view, review })}
                      aria-current={filters.review === review ? "true" : undefined}
                      className={index === 0 ? toggleLink : `${toggleLink} ${toggleDivider}`}
                    >
                      {review ? t("toReview") : t("anyReview")}
                    </Link>
                  ))}
                </nav>
              </div>
            </div>

            <form method="get" action={`/${locale}/app/retained`} className="mb-3 flex flex-wrap items-end gap-3">
              <input type="hidden" name="pack" value={pack.id} />
              <label className={filterLabel}>
                {t("axis")}
                <select name="axis" defaultValue={filters.axis ?? ""} className={textInput}>
                  <option value="">{t("anyAxis")}</option>
                  {axes.map((axis) => (
                    <option key={axis.id} value={axis.id}>
                      {axis.name}
                    </option>
                  ))}
                </select>
              </label>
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
              <label className={filterLabel}>
                {t("author")}
                <select name="author" defaultValue={filters.author ?? ""} className={textInput}>
                  <option value="">{t("anyAuthor")}</option>
                  {members.map((member) => (
                    <option key={member.handle} value={member.handle.toLowerCase()}>
                      {member.name}
                    </option>
                  ))}
                </select>
              </label>
              {filters.period ? <input type="hidden" name="period" value={filters.period} /> : null}
              {filters.review ? <input type="hidden" name="review" value={filters.review} /> : null}
              {filters.q ? <input type="hidden" name="q" value={filters.q} /> : null}
              <button type="submit" className={button}>
                {t("apply")}
              </button>
            </form>

            {active.length > 0 ? (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[0.9375rem]">
                <span className="text-muted">{t("activeFilters")}</span>
                <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
                  {active.map((filter) => (
                    <li key={filter.key}>
                      <Link
                        href={without(filter.key)}
                        aria-label={t("removeFilter", { name: filter.name, value: filter.value })}
                        className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-line-strong bg-surface px-3 text-sm text-ink no-underline hover:bg-hover"
                      >
                        {t("filterChip", { name: filter.name, value: filter.value })}
                        <span aria-hidden="true">×</span>
                      </Link>
                    </li>
                  ))}
                </ul>
                <Link href={retainedPath(locale, { pack: pack.id })} className="text-sm">
                  {t("clearFilters")}
                </Link>
              </div>
            ) : null}

            {filters.q ? (
              <p role="status" className="mt-3 mb-1">
                {t("results", { count: total, q: filters.q })}{" "}
                <Link href={without("q")}>{t("clearSearch")}</Link>
              </p>
            ) : null}
          </section>

          {items.length > 0 ? (
            <ul className="m-0 list-none p-0">
              {items.map((item) => (
                <RetainedRow
                  key={item.id}
                  title={item.title}
                  url={item.url}
                  sourceName={item.sourceName}
                  format={{ kind: item.format, label: formats(item.format) }}
                  dateLabel={formatDate(item.publishedAt ?? item.collectedAt, locale)}
                  summary={item.summary}
                  scoreLabel={t("score", { score: item.score, total: CRITERIA.length })}
                  impact={item.impact}
                  impactLabel={t("impact", { impact: sheet(`impacts.${item.impact}`) })}
                  axisLabel={axisNames.get(item.axis) ?? item.axis}
                  tags={item.tags}
                  tagsLabel={t("tags")}
                  keptLabel={
                    item.decidedAt === null
                      ? undefined
                      : item.authorName === null
                        ? t("keptUnknown", { date: formatDate(item.decidedAt, locale) })
                        : t("keptBy", { name: item.authorName, date: formatDate(item.decidedAt, locale) })
                  }
                  reviewLabel={reviewLabel(item.review)}
                  newTabLabel={t("newTab")}
                >
                  <div className="flex flex-col items-end gap-1 max-sm:flex-row max-sm:flex-wrap max-sm:items-center max-sm:gap-x-4">
                    <Link
                      href={sheetPath(locale, item.id, here)}
                      className={button}
                      aria-label={t("editItem", { title: item.title })}
                    >
                      {t("edit")}
                    </Link>
                    <form action={returnToInbox} className="m-0">
                      <input type="hidden" name="locale" value={locale} />
                      <input type="hidden" name="item" value={item.id} />
                      <input type="hidden" name="returnTo" value={here} />
                      <button
                        type="submit"
                        className={textButton}
                        aria-label={t("returnToInboxItem", { title: item.title })}
                      >
                        {t("returnToInbox")}
                      </button>
                    </form>
                  </div>
                </RetainedRow>
              ))}
            </ul>
          ) : total > 0 ? (
            <LastPageLink locale={locale} href={retainedPath(locale, { ...view, page: lastPage })} />
          ) : (
            <p>
              {filters.review && active.length === 1 && !filters.q ? t("emptyToReview") : t("emptyFilters")} <Link href={retainedPath(locale, { pack: pack.id })}>{t("clearFilters")}</Link>
            </p>
          )}

          <Pagination
            locale={locale}
            page={page}
            lastPage={lastPage}
            pathFor={(target) => retainedPath(locale, { ...view, page: target })}
          />
        </>
      )}
    </main>
  );
}
