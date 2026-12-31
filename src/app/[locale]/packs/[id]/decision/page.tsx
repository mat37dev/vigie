import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { cache, Suspense } from "react";
import { DecisionChain, DecisionStatus } from "@/components/decision-chain";
import { PackTabs } from "@/components/pack-tabs";
import { PublicHeader } from "@/components/public-header";
import { pageFrame, pageTitle } from "@/components/ui";
import { getDb } from "@/db/client";
import { resolveEvidence } from "@/decision/queries";
import { localized } from "@/inbox/format";
import { evidenceEntries } from "@/public/decision";
import { publicMetadata } from "@/public/metadata";
import { formatDay } from "@/public/method";
import { packQuestion, parsePackId, publicDecisionPath } from "@/public/params";
import { markdownToText, shorten } from "@/public/plain-text";
import { getPublicPack } from "@/public/queries";

type Props = {
  params: Promise<{ locale: string; id: string }>;
};

/** Longest description of a shared link: what previews show before cutting it themselves. */
const DESCRIPTION_MAX_LENGTH = 200;

// The metadata and the page read the same pack: one query per request. A pack without a decision has no such page.
const loadDecision = cache(async (id: string) => {
  const packId = parsePackId(id);
  const pack = packId === null ? null : await getPublicPack(getDb(), packId);
  const decision = pack?.config.decision;
  return pack && decision ? { pack, decision } : null;
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, id } = await params;
  const loaded = await loadDecision(id);
  if (!loaded) {
    notFound();
  }
  const { pack, decision } = loaded;
  const t = await getTranslations({ locale, namespace: "PublicDecision" });
  // A shared link says that a draft is one: its preview is often all that is read.
  const text = `${t(`status.${decision.status}`)}. ${markdownToText(localized(decision.text, locale))}`;
  return publicMetadata({
    locale,
    pathFor: (target) => publicDecisionPath(target, pack.id),
    title: t("metaTitle", { name: localized(pack.config.name, locale) }),
    description: shorten(text, DESCRIPTION_MAX_LENGTH),
    type: "article",
  });
}

/**
 * What a watch concludes, readable without an account and without knowing the tool: its question, the kept items
 * and articles that weigh on it with their impact, then the decision. A draft is shown, and says it is one. Like
 * the other public pages, the header is static and the pack is read at request time, so an item put back in the
 * inbox leaves the page at once.
 */
export default async function PublicDecisionPage({ params }: Props) {
  const locale = await getLocale();

  return (
    <>
      <PublicHeader locale={locale} current="packs" />
      <Suspense fallback={<main className={`${pageFrame} flex-1`} />}>
        <DecisionContent params={params} />
      </Suspense>
    </>
  );
}

async function DecisionContent({ params }: Props) {
  const { locale, id } = await params;
  const loaded = await loadDecision(id);
  if (!loaded) {
    notFound();
  }
  const { pack, decision } = loaded;
  const t = await getTranslations({ locale, namespace: "PublicDecision" });
  const pub = await getTranslations({ locale, namespace: "Public" });
  const sheet = await getTranslations({ locale, namespace: "Sheet" });
  const articles = await getTranslations({ locale, namespace: "PublicArticles" });
  const { shown } = await resolveEvidence(getDb(), pack.id, decision.evidence);
  const status = t(`status.${decision.status}`);

  return (
    <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
      <PackTabs locale={locale} pack={pack} current="decision" />
      <h1 className={`${pageTitle} flex flex-wrap items-center gap-x-4 gap-y-2`}>
        {t("title")}
        <DecisionStatus status={decision.status} label={status} />
      </h1>
      <p className="mt-2 mb-10 max-w-lede text-[1.0625rem] leading-normal">
        {t("intro", { name: localized(pack.config.name, locale) })}
      </p>

      <DecisionChain
        question={packQuestion(pack.config, locale)}
        evidence={evidenceEntries(shown, locale, pack.id, {
          item: t("item"),
          article: t("article"),
          impact: (level) => pub("impact", { impact: sheet(`impacts.${level}`) }),
          articleImpact: (count) => t("articleImpact", { count }),
          summaryLang: (lang) => pub(`summaryLang.${lang}`),
          articleLang: (lang) => articles(`lang.${lang}`),
        })}
        decision={{ status: decision.status, text: localized(decision.text, locale) }}
        labels={{
          question: t("question"),
          evidence: t("evidence"),
          evidenceIntro: t("evidenceIntro"),
          noEvidence: t("noEvidence"),
          decision: t("decision"),
          status,
          date: t(`date.${decision.status}`, { date: formatDay(decision.date, locale) }),
          draftNote: decision.status === "draft" ? t("draftNote") : undefined,
        }}
      />
    </main>
  );
}
