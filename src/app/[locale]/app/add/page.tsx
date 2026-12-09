import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { requireUser } from "@/auth/session";
import { ManualForm } from "@/components/manual-form";
import { pageFrame, pageTitle } from "@/components/ui";
import { getDb } from "@/db/client";
import { localized } from "@/inbox/format";
import { firstValue, pickPack } from "@/inbox/params";
import { listPacks } from "@/inbox/queries";
import { emptyManualForm } from "@/manual/form";
import { safeReturnTo } from "@/sheets/paths";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Pick<Props, "params">): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Add" });
  return { title: t("title") };
}

/** Adds an item by hand from a link, for the sources that have no feed. The pack comes from the inbox. */
export default async function AddPage({ params, searchParams }: Props) {
  const { locale } = await params;
  const query = await searchParams;
  // Read the session before touching the database: the page is rendered at request time only.
  await requireUser(locale);
  const t = await getTranslations({ locale, namespace: "Add" });
  const returnTo = safeReturnTo(firstValue(query.returnTo), locale);
  const packs = await listPacks(getDb());
  const pack = pickPack(packs, firstValue(query.pack), new Set());

  return (
    <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
      <div className="max-w-measure">
        <p className="mt-0 mb-2">
          <Link href={returnTo} className="text-[0.9375rem]">
            <span aria-hidden="true">← </span>
            {t("back")}
          </Link>
        </p>
        <h1 className={`${pageTitle} mb-5`}>{t("title")}</h1>
        {pack ? (
          <>
            <p className="mt-0 mb-6">{t("intro")}</p>
            <ManualForm
              locale={locale}
              returnTo={returnTo}
              packs={packs.map((candidate) => ({
                id: candidate.id,
                name: localized(candidate.config.name, locale),
                axes: candidate.config.axes.map((axis) => ({ id: axis.id, name: localized(axis.name, locale) })),
              }))}
              initial={emptyManualForm(pack.id, locale)}
            />
          </>
        ) : (
          <p>{t("noPacks")}</p>
        )}
      </div>
    </main>
  );
}
