import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/auth/session";
import { DigestForm } from "@/components/digest-form";
import { pageFrame, pageTitle } from "@/components/ui";
import { getDb } from "@/db/client";
import { digestsPath, publicDigestPath } from "@/digests/paths";
import { getDigest } from "@/digests/queries";
import { formatWeek } from "@/digests/week";
import { formatDate, localized } from "@/inbox/format";
import { parseItemId } from "@/inbox/params";

type Props = { params: Promise<{ locale: string; id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "DigestForm" });
  return { title: t("metaTitle") };
}

/**
 * Where a digest is written: its title, language and Markdown text, with a preview, and the items it cites,
 * which can be reordered or removed. A draft is saved or published; a published digest is corrected.
 */
export default async function DigestPage({ params }: Props) {
  const { locale, id } = await params;
  // Read the session before touching the database: the page is rendered at request time only.
  const user = await requireUser(locale);
  const digestId = parseItemId(id);
  if (digestId === null) {
    notFound();
  }
  const digest = await getDigest(getDb(), digestId);
  if (!digest) {
    notFound();
  }
  const t = await getTranslations({ locale, namespace: "DigestForm" });
  const list = await getTranslations({ locale, namespace: "Digests" });
  const published = digest.state === "published";
  const axisNames = new Map(digest.pack.config.axes.map((axis) => [axis.id, localized(axis.name, locale)]));

  return (
    <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
      <div className="max-w-measure">
        <p className="mt-0 mb-2">
          <Link href={digestsPath(locale, digest.pack.id)} className="text-[0.9375rem]">
            <span aria-hidden="true">← </span>
            {t("back")}
          </Link>
        </p>
        <h1 className={`${pageTitle} mb-1`}>{t(published ? "titlePublished" : "titleDraft")}</h1>
        <p className="mt-0 mb-4 text-muted">
          {localized(digest.pack.config.name, locale)} · {list("weekOf", { date: formatWeek(digest.week, locale) })}
        </p>
        <div className="mb-8 border-l-4 border-line-strong bg-surface px-3.5 py-2.5">
          <p className="m-0">
            {published && digest.publishedAt ? t("publishedNote", { date: formatDate(digest.publishedAt, locale) }) : t("draftNote")}
          </p>
          {published ? (
            <p className="mt-1 mb-0">
              <Link href={publicDigestPath(locale, digest.pack.id, digest.week, digest.lang)}>{t("viewPublic")}</Link>
            </p>
          ) : null}
        </div>

        <DigestForm
          // Next.js keeps a page left in memory: another member who signs in must not find what was typed there.
          key={user.id}
          memberId={user.id}
          locale={locale}
          digestId={digest.id}
          published={published}
          initial={{ title: digest.title, body: digest.body, lang: digest.lang, items: digest.items.map((item) => String(item.id)) }}
          items={digest.items.map((item) => ({
            id: String(item.id),
            title: item.title,
            axis: item.axis ? (axisNames.get(item.axis) ?? item.axis) : null,
            retained: item.retained,
          }))}
        />
      </div>
    </main>
  );
}
