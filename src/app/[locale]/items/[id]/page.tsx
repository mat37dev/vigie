import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { publicArticlePath } from "@/articles/paths";
import { PublicCitations } from "@/components/public-citations";
import { PublicHeader } from "@/components/public-header";
import { PublicItemSheet } from "@/components/public-item-sheet";
import { SharePage } from "@/components/share-page";
import { pageFrame } from "@/components/ui";
import { publicDigestPath } from "@/digests/paths";
import { formatDate, localized } from "@/inbox/format";
import { CRITERIA } from "@/sheets/fields";
import { keptLabel } from "@/public/members";
import { publicItemMetadata } from "@/public/metadata";
import { publicItemPath, publicPackPath, publicSelectionPath } from "@/public/params";
import { requestItem } from "@/public/request";

type Props = {
  params: Promise<{ locale: string; id: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, id } = await params;
  const found = await requestItem(id);
  if (!found) {
    notFound();
  }
  return publicItemMetadata(locale, found.item);
}

/**
 * The public page of a retained item, to share it or cite it: what its sheet says, without the excerpt or the
 * members. Like the pack page, the header is static and the item comes from the cache.
 */
export default async function PublicItemPage({ params }: Props) {
  const locale = await getLocale();

  return (
    <>
      <PublicHeader locale={locale} current="packs" />
      <Suspense fallback={<main className={`${pageFrame} flex-1`} />}>
        <ItemContent params={params} />
      </Suspense>
    </>
  );
}

async function ItemContent({ params }: Props) {
  const { locale, id } = await params;
  const found = await requestItem(id);
  if (!found) {
    notFound();
  }
  const { item, citations } = found;
  const t = await getTranslations({ locale, namespace: "PublicItem" });
  const pub = await getTranslations({ locale, namespace: "Public" });
  const sheet = await getTranslations({ locale, namespace: "Sheet" });
  const formats = await getTranslations({ locale, namespace: "Formats" });
  const articleLangs = await getTranslations({ locale, namespace: "PublicArticles" });
  const digestLangs = await getTranslations({ locale, namespace: "PublicDigests" });
  const packName = localized(item.pack.config.name, locale);
  const axis = item.pack.config.axes.find((candidate) => candidate.id === item.axis);

  return (
    <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
      <PublicItemSheet
        title={item.title}
        url={item.url}
        sourceName={item.sourceName}
        format={{ kind: item.format, label: formats(item.format) }}
        publishedLabel={t("published", { date: formatDate(item.publishedAt ?? item.collectedAt, locale) })}
        keptLabel={keptLabel(t, item, (date) => formatDate(date, locale))}
        pack={{ name: packName, href: publicPackPath(locale, item.pack.id) }}
        axis={{
          name: axis ? localized(axis.name, locale) : item.axis,
          href: publicSelectionPath(locale, item.pack.id, { axis: item.axis }),
        }}
        summary={item.summary}
        summaryLang={item.summaryLang}
        langBadge={
          item.summaryLang === locale
            ? undefined
            : { code: item.summaryLang.toUpperCase(), label: pub(`summaryLang.${item.summaryLang}`) }
        }
        scoreLabel={pub("score", { score: item.score, total: CRITERIA.length })}
        criteria={CRITERIA.map((criterion) => ({
          label: sheet(`criteria.${criterion}.label`),
          met: item.criteria[criterion],
        }))}
        impact={item.impact}
        impactLabel={sheet(`impacts.${item.impact}`)}
        impactNote={item.impactNote}
        tags={item.tags.map((tag) => ({ name: tag, href: publicSelectionPath(locale, item.pack.id, { tag }) }))}
        links={item.links}
        share={<SharePage locale={locale} path={publicItemPath(locale, item.id)} title={item.title} />}
        labels={{
          back: t("back", { pack: packName }),
          readOriginal: t("readOriginal"),
          newTab: pub("newTab"),
          pack: t("pack"),
          axis: t("axis"),
          summary: t("summary"),
          reliability: t("reliability"),
          met: t("met"),
          notMet: t("notMet"),
          impact: t("impact"),
          tags: t("tags"),
          links: t("links"),
        }}
      />
      <PublicCitations
        heading={t("citedIn")}
        citations={citations.map((citation) => ({
          key: citation.kind === "article" ? `article-${citation.packId}-${citation.slug}` : `digest-${citation.packId}-${citation.week}-${citation.lang}`,
          href:
            citation.kind === "article"
              ? publicArticlePath(locale, citation.packId, citation.slug)
              : publicDigestPath(locale, citation.packId, citation.week, citation.lang),
          title: citation.title,
          lang: citation.lang,
          kindLabel: t(`citationKinds.${citation.kind}`),
          dateLabel: formatDate(citation.publishedAt, locale),
          langBadge:
            citation.lang === locale
              ? undefined
              : {
                  code: citation.lang.toUpperCase(),
                  label: (citation.kind === "article" ? articleLangs : digestLangs)(`lang.${citation.lang}`),
                },
        }))}
      />
    </main>
  );
}
