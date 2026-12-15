import type { Metadata } from "next";
import { useLocale, useTranslations } from "next-intl";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { LatestItemRow } from "@/components/latest-item-row";
import { button, buttonPrimary, pageFrame } from "@/components/ui";
import { getDb } from "@/db/client";
import { formatDate, localized } from "@/inbox/format";
import { CRITERIA } from "@/sheets/fields";
import { keptLabel } from "@/public/members";
import { publicMetadata } from "@/public/metadata";
import { publicHomePath, publicItemPath, publicMethodPath, publicPackPath } from "@/public/params";
import { listLatestPublicItems, listPublicPacks } from "@/public/queries";

// The six steps of the watch cycle, in order. The last one leads back to the first.
const STEPS = ["define", "sources", "collect", "qualify", "publish", "readjust"] as const;

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Home" });
  return publicMetadata({
    locale,
    pathFor: publicHomePath,
    title: t("metaTitle"),
    description: t("description"),
    type: "website",
  });
}

export default function HomePage() {
  const t = useTranslations("Home");
  const locale = useLocale();

  return (
    <main className={`${pageFrame} flex-1 pb-16`}>
      <section className="pt-[clamp(3rem,9vw,6rem)] pb-12">
        {/* The wordmark set large, standing on a horizon line with the signal yellow at its start. */}
        <div className="relative pb-7">
          <h1 className="relative z-10 m-0 font-mark text-[clamp(6rem,24vw,13rem)] leading-[0.82] font-extrabold tracking-[0.01em]">
            {t("title")}
          </h1>
          <span aria-hidden="true" className="absolute inset-x-0 bottom-[3px] h-0.5 bg-ink" />
          <span aria-hidden="true" className="absolute bottom-0 left-0 h-2 w-28 bg-signal" />
        </div>
        <p className="mt-7 mb-0 max-w-lede text-[clamp(1.1875rem,2.4vw,1.375rem)] leading-[1.45]">
          {t("description")}
        </p>
        <p className="mt-8 mb-0 flex flex-wrap gap-3">
          <Link href={`/${locale}/login`} className={buttonPrimary}>
            {t("signIn")}
          </Link>
          <a href="https://github.com/mat37dev/vigie" className={button}>
            {t("repository")}
          </a>
        </p>
      </section>

      <section id="packs" aria-labelledby="packs-title" className="mb-14 scroll-mt-4">
        <h2 id="packs-title" className="m-0 text-[2rem]">
          {t("packsTitle")}
        </h2>
        <p className="mt-2 mb-5 max-w-lede text-muted">{t("packsIntro")}</p>
        <Suspense fallback={null}>
          <PackList locale={locale} />
        </Suspense>
      </section>

      <section aria-labelledby="latest-title" className="mb-16">
        <h2 id="latest-title" className="m-0 text-[2rem]">
          {t("latestTitle")}
        </h2>
        <p className="mt-2 mb-3 max-w-lede text-muted">{t("latestIntro")}</p>
        <Suspense fallback={null}>
          <LatestItems locale={locale} />
        </Suspense>
      </section>

      <section aria-labelledby="cycle-title">
        <h2 id="cycle-title" className="m-0 text-[2rem]">
          {t("cycleTitle")}
        </h2>
        <p className="mt-2 mb-8 max-w-lede text-muted">{t("cycleIntro")}</p>

        {/* The cycle drawn as a route: a line through six stops, across on wide screens and down on phones. */}
        <ol className="m-0 grid list-none grid-cols-6 gap-5 p-0 max-[52rem]:grid-cols-1 max-[52rem]:gap-6 max-[52rem]:pl-8">
          {STEPS.map((step, index) => (
            <li key={step} className="relative pt-[1.875rem] max-[52rem]:pt-0">
              <span
                aria-hidden="true"
                className="absolute top-0 left-0 z-10 size-3.5 rounded-full border-2 border-ink bg-signal max-[52rem]:top-[0.3rem] max-[52rem]:-left-8"
              />
              {index < STEPS.length - 1 ? (
                <span
                  aria-hidden="true"
                  className="absolute top-[6px] left-0 h-0.5 w-[calc(100%+1.25rem)] bg-ink max-[52rem]:top-[0.3rem] max-[52rem]:left-[calc(-2rem+6px)] max-[52rem]:h-[calc(100%+1.5rem)] max-[52rem]:w-0.5"
                />
              ) : null}
              <h3 className="mt-0 mb-1.5 text-[1.375rem]">{t(`steps.${step}.name`)}</h3>
              <p className="m-0 text-[0.9375rem] leading-[1.45] text-muted">{t(`steps.${step}.text`)}</p>
            </li>
          ))}
        </ol>

        <p className="relative mt-6 mb-0 pt-8 text-[0.9375rem] text-muted max-[52rem]:pt-0 max-[52rem]:pl-8">
          {/* The dashed way back, from the last stop to the first. */}
          <span
            aria-hidden="true"
            className="absolute top-0 right-[calc((100%-6.25rem)/6-7px)] left-[7px] h-5 rounded-b-xl border-2 border-t-0 border-dashed border-line-strong max-[52rem]:hidden"
          />
          {t("cycleLoop")}
        </p>
      </section>
    </main>
  );
}

/**
 * Each pack with its question, how many of its items were kept, and the ways into it. The packs live in the
 * database, which is read at request time: the rest of the home page stays static.
 */
async function PackList({ locale }: { locale: string }) {
  await connection();
  const packs = await listPublicPacks(getDb());
  const t = await getTranslations({ locale, namespace: "Home" });
  if (packs.length === 0) {
    return <p className="m-0">{t("noPacks")}</p>;
  }

  return (
    <ul className="m-0 grid list-none grid-cols-2 gap-x-8 gap-y-8 p-0 max-[52rem]:grid-cols-1">
      {packs.map((pack) => (
        <li key={pack.id} data-pack={pack.id} className="flex flex-col border-t-2 border-ink pt-3">
          <h3 className="mt-0 mb-1 text-[1.75rem]">
            <Link href={publicPackPath(locale, pack.id)}>{localized(pack.config.name, locale)}</Link>
          </h3>
          <p className="mt-0 mb-3 max-w-measure text-[0.9375rem] leading-[1.45] text-muted">
            {localized(pack.config.description, locale)}
          </p>
          <p data-count className="mt-auto mb-1 text-[0.9375rem] font-bold tabular-nums">
            {t("packCount", { count: pack.retained })}
          </p>
          <p className="m-0 flex flex-wrap gap-x-5 gap-y-1 text-[0.9375rem]">
            <Link href={publicPackPath(locale, pack.id)} className="inline-flex min-h-8 items-center">
              {t("packItems")}
            </Link>
            <Link href={publicMethodPath(locale, pack.id)} className="inline-flex min-h-8 items-center">
              {t("packMethod")}
            </Link>
          </p>
        </li>
      ))}
    </ul>
  );
}

/** The latest items kept in every pack, or what will come there while nothing is kept yet. */
async function LatestItems({ locale }: { locale: string }) {
  await connection();
  const items = await listLatestPublicItems(getDb());
  const t = await getTranslations({ locale, namespace: "Home" });
  const pub = await getTranslations({ locale, namespace: "Public" });
  const item = await getTranslations({ locale, namespace: "PublicItem" });
  if (items.length === 0) {
    return (
      <div data-latest-empty className="max-w-measure rounded-lg border-[1.5px] border-dashed border-line-strong px-5 py-4">
        <p className="m-0 font-bold">{t("latestEmpty")}</p>
        <p className="mt-1 mb-0 text-[0.9375rem] text-muted">{t("latestEmptyText")}</p>
      </div>
    );
  }

  return (
    <ul className="m-0 list-none p-0">
      {items.map((latest) => (
        <LatestItemRow
          key={latest.id}
          title={latest.title}
          href={publicItemPath(locale, latest.id)}
          pack={{ name: localized(latest.pack.config.name, locale), href: publicPackPath(locale, latest.pack.id) }}
          keptLabel={keptLabel(item, latest, (date) => formatDate(date, locale))}
          scoreLabel={pub("score", { score: latest.score, total: CRITERIA.length })}
          summary={latest.summary}
          summaryLang={latest.summaryLang}
          langBadge={
            latest.summaryLang === locale
              ? undefined
              : { code: latest.summaryLang.toUpperCase(), label: pub(`summaryLang.${latest.summaryLang}`) }
          }
        />
      ))}
    </ul>
  );
}
