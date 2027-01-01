import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { MarkdownText } from "@/components/markdown-text";
import { LangBadge } from "@/components/lang-badge";
import { PublicCitedItems } from "@/components/public-cited-items";
import { PublicHeader } from "@/components/public-header";
import { SharePage } from "@/components/share-page";
import { pageFrame, pageTitle } from "@/components/ui";
import { publicDigestPath, publicDigestsPath } from "@/digests/paths";
import { formatWeek } from "@/digests/week";
import { formatDate, localized } from "@/inbox/format";
import { publicMetadata } from "@/public/metadata";
import { publicPackPath } from "@/public/params";
import { publicationPreview } from "@/public/preview";
import { requestDigest } from "@/public/request";

type Props = {
  params: Promise<{ locale: string; id: string; slug: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, id, slug } = await params;
  const digest = await requestDigest(id, slug);
  if (!digest) {
    notFound();
  }
  const t = await getTranslations({ locale, namespace: "PublicDigests" });
  const kind = await getTranslations({ locale, namespace: "PublicFeed" });
  return publicMetadata({
    locale,
    pathFor: (target) => publicDigestPath(target, digest.pack.id, digest.week, digest.lang),
    title: `${digest.title} · Vigie`,
    description: t("digestDescription", {
      name: localized(digest.pack.config.name, locale),
      date: formatWeek(digest.week, locale),
    }),
    type: "article",
    preview: { path: publicDigestPath(locale, digest.pack.id, digest.week, digest.lang), texts: publicationPreview(digest, kind("digest"), locale) },
  });
}

/**
 * A published digest, readable without an account: its text, with the date of its last correction, and the
 * items it cites that are still kept, each linking to its public page. A correction expires the cache of
 * the public pages, so it shows at the next visit.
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
  const digest = await requestDigest(id, slug);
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
          <div lang={locale} className="mt-1 flex flex-wrap items-center gap-x-5 gap-y-2">
            <SharePage locale={locale} path={publicDigestPath(locale, digest.pack.id, digest.week, digest.lang)} title={digest.title} />
          </div>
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
