import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { PublicHeader } from "@/components/public-header";
import { pageFrame, pageTitle } from "@/components/ui";
import { localized } from "@/inbox/format";
import { publicMetadata } from "@/public/metadata";
import { publicMethodPath, publicSiteMethodPath } from "@/public/params";
import { requestPublicPacks } from "@/public/request";
import { CRITERIA } from "@/sheets/fields";

// The six steps of the watch cycle, in order. The last one leads back to the first.
const STEPS = ["define", "sources", "collect", "qualify", "publish", "readjust"] as const;

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Method" });
  // The addresses are those of the running server, which a build may not know. The frame of the page stays static.
  await connection();
  return publicMetadata({
    locale,
    pathFor: publicSiteMethodPath,
    title: t("metaTitle"),
    description: t("intro"),
    type: "website",
  });
}

/**
 * The method shared by every pack: the watch cycle, what tells the official feed from the selection, and the
 * reliability grid. Each pack's own sources are on its "method and sources" page, linked at the end.
 */
export default async function MethodPage() {
  const locale = await getLocale();
  const t = await getTranslations({ locale, namespace: "Method" });
  const sheet = await getTranslations({ locale, namespace: "Sheet" });

  return (
    <>
      <PublicHeader locale={locale} current="method" />
      <main className={`${pageFrame} flex-1 pt-8 pb-16`}>
        <h1 className={pageTitle}>{t("title")}</h1>
        <p className="mt-3 mb-0 max-w-lede text-[1.125rem] leading-[1.45]">{t("intro")}</p>

        <section data-cycle aria-labelledby="cycle-title" className="mt-12">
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

        <section aria-labelledby="feed-title" className="mt-14">
          <h2 id="feed-title" className="m-0 text-[2rem]">
            {t("feedTitle")}
          </h2>
          <p className="mt-2 mb-0 max-w-lede">{t("feedText")}</p>
        </section>

        <section data-grid aria-labelledby="grid-title" className="mt-14">
          <h2 id="grid-title" className="m-0 text-[2rem]">
            {t("gridTitle")}
          </h2>
          <p className="mt-2 mb-4 max-w-lede text-muted">{t("gridIntro")}</p>
          <ol className="m-0 grid max-w-[52rem] grid-cols-2 gap-x-8 gap-y-4 pl-5 max-[52rem]:grid-cols-1">
            {CRITERIA.map((criterion) => (
              <li key={criterion}>
                <p className="m-0 font-bold">{sheet(`criteria.${criterion}.label`)}</p>
                <p className="m-0 text-[0.9375rem] text-muted">{sheet(`criteria.${criterion}.hint`)}</p>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="packs-title" className="mt-14">
          <h2 id="packs-title" className="m-0 text-[2rem]">
            {t("packsTitle")}
          </h2>
          <p className="mt-2 mb-4 max-w-lede text-muted">{t("packsIntro")}</p>
          <Suspense fallback={null}>
            <PackMethodLinks locale={locale} />
          </Suspense>
        </section>
      </main>
    </>
  );
}

async function PackMethodLinks({ locale }: { locale: string }) {
  const packs = await requestPublicPacks();
  const t = await getTranslations({ locale, namespace: "Method" });
  return (
    <ul className="m-0 flex list-none flex-col gap-2 p-0">
      {packs.map((pack) => (
        <li key={pack.id}>
          <Link href={publicMethodPath(locale, pack.id)}>{t("packLink", { name: localized(pack.config.name, locale) })}</Link>
        </li>
      ))}
    </ul>
  );
}
