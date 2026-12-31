import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { requireUser } from "@/auth/session";
import { SampleRow } from "@/components/sample-row";
import { button, pageFrame, pageTitle, tab } from "@/components/ui";
import { getDb } from "@/db/client";
import { filterSamplePath } from "@/filter-sample/paths";
import { getFilterSample, SAMPLE_SIZE, SAMPLE_WINDOW_DAYS, type SampledItem } from "@/filter-sample/queries";
import { formatDate, localized } from "@/inbox/format";
import { firstValue, pickPack } from "@/inbox/params";
import { listOwnedPackIds, listPacks } from "@/inbox/queries";
import { readjustmentPath } from "@/sources/readjustment";
import { rescue } from "./actions";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Pick<Props, "params">): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "FilterSample" });
  return { title: t("title") };
}

/**
 * The weekly sample of the items the filter set aside, for one pack: the members look for those that should have come
 * in, and rescue them. The first visit of the week draws the sample, which then stays the same for everybody.
 */
export default async function FilterSamplePage({ params, searchParams }: Props) {
  const { locale } = await params;
  const query = await searchParams;
  // Read the session before touching the database: the page is rendered at request time only.
  const user = await requireUser(locale);
  const t = await getTranslations({ locale, namespace: "FilterSample" });
  const formatWord = await getTranslations({ locale, namespace: "Formats" });
  const db = getDb();

  const packs = await listPacks(db);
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

  const { drawnAt, items } = await getFilterSample(db, pack.id, new Date());
  const rescuedCount = items.filter((item) => item.status === "rescued").length;
  const axisNames = new Map(pack.config.axes.map((axis) => [axis.id, localized(axis.name, locale)]));
  const statusLabel = (item: SampledItem) => {
    if (item.status === "letIn") {
      return t("letIn");
    }
    if (item.rescuedAt === null) {
      return undefined;
    }
    const date = formatDate(item.rescuedAt, locale);
    return item.rescuedBy ? t("rescuedBy", { name: item.rescuedBy, date }) : t("rescuedUnknown", { date });
  };

  return (
    <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
      <h1 className={pageTitle}>{t("title")}</h1>
      <p className="mt-3 mb-3 max-w-measure text-muted">{t("intro", { size: SAMPLE_SIZE })}</p>
      <p className="mt-0 mb-6">
        <Link href={readjustmentPath(locale, { pack: pack.id })}>{t("readjustmentLink")}</Link>
      </p>

      <nav className="mb-4 flex flex-wrap gap-x-7 border-b border-line" aria-label={t("packs")}>
        {packs.map((candidate) => (
          <Link
            key={candidate.id}
            href={filterSamplePath(locale, candidate.id)}
            aria-current={candidate.id === pack.id ? "page" : undefined}
            className={tab}
          >
            {localized(candidate.config.name, locale)}
          </Link>
        ))}
      </nav>

      {drawnAt === null ? (
        <p>{t("empty", { days: SAMPLE_WINDOW_DAYS })}</p>
      ) : (
        <>
          <p role="status" className="mt-0 mb-2">
            {t("drawn", { count: items.length, date: formatDate(drawnAt, locale), days: SAMPLE_WINDOW_DAYS })}{" "}
            <strong data-rescued-count className="whitespace-nowrap">{t("rescuedCount", { count: rescuedCount })}</strong>
          </p>
          <ul data-filter-sample className="m-0 list-none p-0">
            {items.map((item) => (
              <SampleRow
                key={item.id}
                title={item.title}
                url={item.url}
                sourceName={item.sourceName}
                format={{ kind: item.format, label: formatWord(item.format) }}
                dateLabel={formatDate(item.publishedAt ?? item.collectedAt, locale)}
                excerpt={item.excerpt}
                axes={item.axes.map((axis) => axisNames.get(axis) ?? axis)}
                newTabLabel={t("newTab")}
                statusLabel={statusLabel(item)}
              >
                {item.status === "setAside" ? (
                  <form action={rescue} className="m-0">
                    <input type="hidden" name="locale" value={locale} />
                    <input type="hidden" name="item" value={item.id} />
                    <button type="submit" className={button} aria-label={t("rescueItem", { title: item.title })}>
                      {t("rescue")}
                    </button>
                  </form>
                ) : null}
              </SampleRow>
            ))}
          </ul>
        </>
      )}
    </main>
  );
}
