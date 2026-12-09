import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache, Suspense } from "react";
import { MarkdownText } from "@/components/markdown-text";
import { LangBadge } from "@/components/lang-badge";
import { PublicCitedItems } from "@/components/public-cited-items";
import { PublicHeader } from "@/components/public-header";
import { pageFrame, pageTitle } from "@/components/ui";
import { getDb } from "@/db/client";
import { parseDigestSlug, publicDigestPath, publicDigestsPath } from "@/digests/paths";
import { getPublishedDigest } from "@/digests/queries";
import { formatWeek } from "@/digests/week";
import { formatDate, localized } from "@/inbox/format";
import { publicMetadata } from "@/public/metadata";
import { parsePackId, publicPackPath } from "@/public/params";

type Props = {
  params: Promise<{ locale: string; id: string; slug: string }>;
};

// The metadata and the page read the same digest: one query per request. A draft is null, like a missing one.
const loadDigest = cache(async (id: string, slug: string) => {
  const packId = parsePackId(id);
  const parsed = parseDigestSlug(slug);
  return packId === null || parsed === null ? null : getPublishedDigest(getDb(), packId, parsed.week, parsed.lang);
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, id, slug } = await params;
  const digest = await loadDigest(id, slug);
  if (!digest) {
    notFound();
  }
  const t = await getTranslations({ locale, namespace: "PublicDigests" });
  return publicMetadata({
    locale,
    pathFor: (target) => publicDigestPath(target, digest.pack.id, digest.week, digest.lang),
    title: `${digest.title} · Vigie`,
    description: t("digestDescription", {
      name: localized(digest.pack.config.name, locale),
      date: formatWeek(digest.week, locale),
    }),
    type: "article",
  });
}

/**
 * A published digest, readable without an account: its text, with the date of its last correction, and the
 * items it cites that are still kept, each linking to its public page. Read at request time, so a correction
 * shows at once.
 */
export default async function PublicDigestPage({ params }: Props) {
  const locale = await getLocale();

  return (
    <>
      <PublicHeader locale={locale} current="packs" />
      <Suspense fallback={<main className={`${pageFrame} flex-1`} />}>
        <DigestContent params={params} />
      </Suspense>
    </>
  );
}

async function DigestContent({ params }: Props) {
  const { locale, id, slug } = await params;
  const digest = await loadDigest(id, slug);
  if (!digest) {
    notFound();
  }
  const t = await getTranslations({ locale, namespace: "PublicDigests" });
  const pub = await getTranslations({ locale, namespace: "Public" });
  const name = localized(digest.pack.config.name, locale);
  const axes = new Map(digest.pack.config.axes.map((axis) => [axis.id, localized(axis.name, locale)]));

  return (
    <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
      <p className="mt-0 mb-2 flex flex-wrap gap-x-5 text-[0.9375rem]">
        <Link href={publicDigestsPath(locale, digest.pack.id)}>
          <span aria-hidden="true">← </span>
          {t("allDigests", { pack: name })}
        </Link>
      </p>
      <article className="max-w-measure" lang={digest.lang}>
        <header className="mb-6">
          <h1 className={`${pageTitle} wrap-anywhere`}>{digest.title}</h1>
          <p lang={locale} className="mt-2 mb-0 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[0.9375rem] text-muted">
            {digest.lang === locale ? null : <LangBadge code={digest.lang.toUpperCase()} label={t(`lang.${digest.lang}`)} />}
            <Link href={publicPackPath(locale, digest.pack.id)} className="font-bold">
              {name}
            </Link>
            <span>{t("weekOf", { date: formatWeek(digest.week, locale) })}</span>
            <span>{t("publishedOn", { date: formatDate(digest.publishedAt, locale) })}</span>
            {digest.correctedAt ? (
              <span data-corrected className="font-bold text-ink">
                {t("correctedOn", { date: formatDate(digest.correctedAt, locale) })}
              </span>
            ) : null}
          </p>
        </header>

        <MarkdownText body={digest.body} />

        <PublicCitedItems
          locale={locale}
          packId={digest.pack.id}
          items={digest.items}
          heading={t("cited")}
          countLabel={t("citedCount", { count: digest.items.length })}
          axisName={(axis) => axes.get(axis) ?? axis}
          summaryLangLabel={(lang) => pub(`summaryLang.${lang}`)}
        />
      </article>
    </main>
  );
}
