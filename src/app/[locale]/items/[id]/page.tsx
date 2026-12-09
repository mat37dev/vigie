import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { cache, Suspense } from "react";
import { PublicHeader } from "@/components/public-header";
import { PublicItemSheet } from "@/components/public-item-sheet";
import { pageFrame } from "@/components/ui";
import { getDb } from "@/db/client";
import { formatDate, localized } from "@/inbox/format";
import { parseItemId } from "@/inbox/params";
import { CRITERIA } from "@/sheets/fields";
import { publicItemMetadata } from "@/public/metadata";
import { publicPackPath } from "@/public/params";
import { getPublicItem } from "@/public/queries";

type Props = {
  params: Promise<{ locale: string; id: string }>;
};

// The metadata and the page read the same item: one query per request. Anything but a retained item is null.
const loadItem = cache(async (id: string) => {
  const itemId = parseItemId(id);
  return itemId === null ? null : getPublicItem(getDb(), itemId);
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, id } = await params;
  const item = await loadItem(id);
  if (!item) {
    notFound();
  }
  return publicItemMetadata(locale, item);
}

/**
 * The public page of a retained item, to share it or cite it: what its sheet says, without the excerpt or the
 * members. Like the pack page, the header is static and the item is read at request time.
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
  const item = await loadItem(id);
  if (!item) {
    notFound();
  }
  const t = await getTranslations({ locale, namespace: "PublicItem" });
  const pub = await getTranslations({ locale, namespace: "Public" });
  const sheet = await getTranslations({ locale, namespace: "Sheet" });
  const packName = localized(item.pack.config.name, locale);
  const axis = item.pack.config.axes.find((candidate) => candidate.id === item.axis);

  return (
    <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
      <PublicItemSheet
        title={item.title}
        url={item.url}
        sourceName={item.sourceName}
        publishedLabel={t("published", { date: formatDate(item.publishedAt ?? item.collectedAt, locale) })}
        keptLabel={item.decidedAt ? t("kept", { date: formatDate(item.decidedAt, locale) }) : undefined}
        pack={{ name: packName, href: publicPackPath(locale, item.pack.id) }}
        axis={{
          name: axis ? localized(axis.name, locale) : item.axis,
          href: publicPackPath(locale, item.pack.id, { axis: item.axis }),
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
        tags={item.tags.map((tag) => ({ name: tag, href: publicPackPath(locale, item.pack.id, { tag }) }))}
        links={item.links}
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
    </main>
  );
}
