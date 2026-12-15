import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache, Suspense } from "react";
import { LangBadge } from "@/components/lang-badge";
import { LastPageLink, Pagination } from "@/components/pagination";
import { publicArticlesPath } from "@/articles/paths";
import { PackTabs } from "@/components/pack-tabs";
import { PublicHeader } from "@/components/public-header";
import { pageFrame, pageTitle } from "@/components/ui";
import { getDb } from "@/db/client";
import { publicDigestPath, publicDigestsPath } from "@/digests/paths";
import { listPublishedDigests, PUBLIC_DIGESTS_PAGE_SIZE } from "@/digests/queries";
import { formatWeek } from "@/digests/week";
import { formatDate, localized } from "@/inbox/format";
import { firstValue, parsePage } from "@/inbox/params";
import { publicMetadata } from "@/public/metadata";
import { parsePackId } from "@/public/params";
import { getPublicPack } from "@/public/queries";

type Props = {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

// The metadata and the page read the same pack: one query per request.
const loadPack = cache(async (id: string) => {
  const packId = parsePackId(id);
  return packId === null ? null : getPublicPack(getDb(), packId);
});

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { locale, id } = await params;
  const pack = await loadPack(id);
  if (!pack) {
    notFound();
  }
  const page = parsePage(firstValue((await searchParams).page));
  const t = await getTranslations({ locale, namespace: "PublicDigests" });
  const name = localized(pack.config.name, locale);
  return publicMetadata({
    locale,
    pathFor: (target) => publicDigestsPath(target, pack.id, page),
    title: t("metaTitle", { name }),
    description: t("metaDescription", { name }),
    type: "website",
  });
}

/**
 * The published digests of a pack, the latest week first, readable without an account. Drafts never show. The
 * list is read at request time, so a digest appears as soon as it is published.
 */
export default async function PublicDigestsPage({ params, searchParams }: Props) {
  const locale = await getLocale();

  return (
    <>
      <PublicHeader locale={locale} current="packs" />
      <Suspense fallback={<main className={`${pageFrame} flex-1`} />}>
        <DigestsContent params={params} searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function DigestsContent({ params, searchParams }: Props) {
  const { locale, id } = await params;
  const pack = await loadPack(id);
  if (!pack) {
    notFound();
  }
  const page = parsePage(firstValue((await searchParams).page));
  const t = await getTranslations({ locale, namespace: "PublicDigests" });
  const name = localized(pack.config.name, locale);
  const packText = await getTranslations({ locale, namespace: "PublicPack" });
  const { digests, total } = await listPublishedDigests(getDb(), pack.id, page);
  const lastPage = Math.max(1, Math.ceil(total / PUBLIC_DIGESTS_PAGE_SIZE));

  return (
    <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
      <PackTabs locale={locale} pack={pack} current="digests" />
      <h1 className={pageTitle}>{t("title")}</h1>
      <p className="mt-2 mb-8 max-w-lede text-[1.0625rem] leading-normal">{t("intro", { name })}</p>

      {total === 0 ? (
        <p className="max-w-measure font-bold">{t("empty")}</p>
      ) : digests.length === 0 ? (
        <LastPageLink locale={locale} href={publicDigestsPath(locale, pack.id, lastPage)} />
      ) : (
        <ul className="m-0 max-w-measure list-none border-t border-line p-0">
          {digests.map((digest) => (
            <li key={`${digest.week}-${digest.lang}`} data-digest={`${digest.week}-${digest.lang}`} className="border-b border-line py-4">
              <h2 className="mt-0 mb-1 flex items-start gap-2 font-sans text-[1.1875rem] leading-[1.3] font-bold tracking-normal wrap-anywhere">
                <Link
                  href={publicDigestPath(locale, pack.id, digest.week, digest.lang)}
                  lang={digest.lang}
                  className="min-w-0 text-inherit no-underline decoration-link decoration-2 hover:underline"
                >
                  {digest.title}
                </Link>
                {digest.lang === locale ? null : <LangBadge code={digest.lang.toUpperCase()} label={t(`lang.${digest.lang}`)} />}
              </h2>
              <p className="m-0 flex flex-wrap gap-x-3.5 text-sm text-muted">
                <span className="font-bold text-ink">{t("weekOf", { date: formatWeek(digest.week, locale) })}</span>
                <span>{t("publishedOn", { date: formatDate(digest.publishedAt, locale) })}</span>
                {digest.correctedAt ? <span>{t("correctedOn", { date: formatDate(digest.correctedAt, locale) })}</span> : null}
              </p>
            </li>
          ))}
        </ul>
      )}

      <Pagination locale={locale} page={page} lastPage={lastPage} pathFor={(target) => publicDigestsPath(locale, pack.id, target)} />

      {/* The articles share this tab: they go further than a week. */}
      <p className="mt-8 mb-0 text-[0.9375rem]">
        <Link href={publicArticlesPath(locale, pack.id)} data-articles-link>
          {packText("articlesLink")}
        </Link>
      </p>
    </main>
  );
}
