import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { requireUser } from "@/auth/session";
import { buttonPrimary, pageFrame, pageTitle, sectionLabel, tab } from "@/components/ui";
import { getDb } from "@/db/client";
import { DIGEST_LANGS } from "@/digests/fields";
import { digestPath, digestsPath, publicDigestPath } from "@/digests/paths";
import { listPackDigests } from "@/digests/queries";
import { currentWeek, formatWeek } from "@/digests/week";
import { formatDate, localized } from "@/inbox/format";
import { firstValue, pickPack } from "@/inbox/params";
import { listOwnedPackIds, listPacks } from "@/inbox/queries";
import { startDigest } from "./actions";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const chip = "inline-flex items-center rounded px-2 text-[0.8125rem] font-bold";

export async function generateMetadata({ params }: Pick<Props, "params">): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Digests" });
  return { title: t("title") };
}

/**
 * The digests of a pack, drafts and published ones, the latest week first, and the way to start this week's.
 * The pack is chosen like on the other private pages: the requested one, else the first where the member owns
 * a source.
 */
export default async function DigestsPage({ params, searchParams }: Props) {
  const { locale } = await params;
  const query = await searchParams;
  // Read the session before touching the database: the page is rendered at request time only.
  const user = await requireUser(locale);
  const t = await getTranslations({ locale, namespace: "Digests" });
  const sheet = await getTranslations({ locale, namespace: "Sheet" });
  const db = getDb();

  const packs = await listPacks(db);
  const requested = firstValue(query.pack);
  const owned = packs.some((candidate) => candidate.id === requested) ? new Set<string>() : await listOwnedPackIds(db, user.handle);
  const pack = pickPack(packs, requested, owned);
  if (!pack) {
    return (
      <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
        <h1 className={pageTitle}>{t("title")}</h1>
        <p>{t("noPacks")}</p>
      </main>
    );
  }

  const digests = await listPackDigests(db, pack.id);
  const week = currentWeek(new Date());
  const date = (value: Date) => formatDate(value, locale);

  return (
    <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
      <h1 className={`${pageTitle} mb-2`}>{t("title")}</h1>
      <p className="mt-0 mb-5 max-w-lede text-muted">{t("intro")}</p>

      <nav className="mb-6 flex flex-wrap gap-x-7 border-b border-line" aria-label={t("packs")}>
        {packs.map((candidate) => (
          <Link
            key={candidate.id}
            href={digestsPath(locale, candidate.id)}
            aria-current={candidate.id === pack.id ? "page" : undefined}
            className={tab}
          >
            {localized(candidate.config.name, locale)}
          </Link>
        ))}
      </nav>

      <section aria-labelledby="digest-start" className="mb-10 max-w-measure rounded-lg border border-line bg-surface p-5 max-sm:p-4">
        <h2 id="digest-start" className="mt-0 mb-1 text-[1.5rem]">
          {t("startTitle")}
        </h2>
        <p className="mt-0 mb-4 text-[0.9375rem] text-muted">{t("startHelp", { date: formatWeek(week, locale) })}</p>
        <form action={startDigest} className="flex flex-wrap items-end gap-x-6 gap-y-3">
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="pack" value={pack.id} />
          <fieldset className="m-0 flex flex-wrap items-center gap-x-5 border-0 p-0">
            <legend className="mb-1 p-0 text-[0.9375rem] font-bold">{t("startLang")}</legend>
            {DIGEST_LANGS.map((lang) => (
              <label key={lang} className="inline-flex min-h-11 cursor-pointer items-center gap-2.5">
                <input type="radio" name="lang" value={lang} defaultChecked={lang === locale} className="size-5 accent-ink" />
                {sheet(`langs.${lang}`)}
              </label>
            ))}
          </fieldset>
          <button type="submit" className={buttonPrimary}>
            {t("start")}
          </button>
        </form>
      </section>

      <section aria-labelledby="digest-list" className="max-w-measure">
        <h2 id="digest-list" className={sectionLabel}>
          {t("listTitle")}
        </h2>
        {digests.length === 0 ? (
          <p className="m-0">{t("empty")}</p>
        ) : (
          <ul className="m-0 list-none border-t border-line p-0">
            {digests.map((digest) => (
              <li key={digest.id} data-digest={digest.id} data-state={digest.state} className="border-b border-line py-4">
                <h3 className="mt-0 mb-1 font-sans text-[1.1875rem] leading-[1.3] font-bold tracking-normal wrap-anywhere">
                  <Link href={digestPath(locale, digest.id)} className="text-inherit no-underline decoration-link decoration-2 hover:underline">
                    {digest.title}
                  </Link>
                </h3>
                <p className="mt-0 mb-1.5 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-sm text-muted">
                  <span className={`${chip} ${digest.state === "published" ? "bg-ink text-paper" : "border border-line-strong text-ink"}`}>
                    {t(`states.${digest.state}`)}
                  </span>
                  <span>{t("weekOf", { date: formatWeek(digest.week, locale) })}</span>
                  <span>{sheet(`langs.${digest.lang}`)}</span>
                  <span>
                    {digest.correctedAt
                      ? t("correctedOn", { date: date(digest.correctedAt) })
                      : digest.publishedAt
                        ? t("publishedOn", { date: date(digest.publishedAt) })
                        : t("updatedOn", { date: date(digest.updatedAt) })}
                  </span>
                  <span className="tabular-nums">{t("itemCount", { count: digest.itemCount })}</span>
                </p>
                <p className="m-0 flex flex-wrap gap-x-5 text-[0.9375rem]">
                  <Link href={digestPath(locale, digest.id)} aria-label={t("editDigest", { title: digest.title })} className="inline-flex min-h-8 items-center">
                    {t("edit")}
                  </Link>
                  {digest.state === "published" ? (
                    <Link
                      href={publicDigestPath(locale, pack.id, digest.week, digest.lang)}
                      aria-label={t("publicPageOf", { title: digest.title })}
                      className="inline-flex min-h-8 items-center"
                    >
                      {t("publicPage")}
                    </Link>
                  ) : null}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
