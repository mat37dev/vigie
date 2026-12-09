import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/auth/session";
import { SheetForm } from "@/components/sheet-form";
import { pageFrame, pageTitle } from "@/components/ui";
import { getDb } from "@/db/client";
import { formatDate, localized } from "@/inbox/format";
import { firstValue, parseItemId, safeHttpUrl } from "@/inbox/params";
import { emptySheetForm, sheetFormFromSheet } from "@/sheets/form";
import { safeReturnTo } from "@/sheets/paths";
import { getSheet, getSheetItem } from "@/sheets/queries";

type Props = {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Pick<Props, "params">): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Sheet" });
  return { title: t("metaTitle") };
}

/**
 * The qualification sheet of an item. A new item opens the form to keep it, a retained one opens the same
 * form with its sheet, to edit it or put the item back in the inbox. A discarded or filtered item only shows
 * its state. This is the private area, so the item's excerpt is shown.
 */
export default async function SheetPage({ params, searchParams }: Props) {
  const { locale, id } = await params;
  const query = await searchParams;
  // Read the session before touching the database: the page is rendered at request time only.
  await requireUser(locale);
  const itemId = parseItemId(id);
  if (itemId === null) {
    notFound();
  }
  const db = getDb();
  const item = await getSheetItem(db, itemId);
  if (!item) {
    notFound();
  }
  const t = await getTranslations({ locale, namespace: "Sheet" });
  const returnTo = safeReturnTo(firstValue(query.returnTo), locale);
  const axisNames = new Map(item.packConfig.axes.map((axis) => [axis.id, localized(axis.name, locale)]));
  const href = safeHttpUrl(item.url);
  const open = item.state === "new" || item.state === "retained";
  // A new item may have a sheet left by an earlier keep: the form starts from it.
  const sheet = open ? await getSheet(db, item.id) : null;

  return (
    <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
      <div className="max-w-measure">
        <p className="mt-0 mb-2">
          <Link href={returnTo} className="text-[0.9375rem]">
            <span aria-hidden="true">← </span>
            {t("back")}
          </Link>
        </p>
        <h1 className={`${pageTitle} mb-5`}>{t(item.state === "retained" ? "titleEdit" : "titleKeep")}</h1>

        <section aria-labelledby="sheet-item" className="mb-8 rounded-lg border border-line bg-surface p-5 max-sm:p-4">
          <h2
            id="sheet-item"
            className="mt-0 mb-1 font-sans text-[1.1875rem] leading-[1.3] font-bold tracking-normal wrap-anywhere"
          >
            {href ? (
              <a href={href} target="_blank" rel="noopener noreferrer" className="decoration-2">
                {item.title}
                <span className="sr-only"> {t("newTab")}</span>
              </a>
            ) : (
              item.title
            )}
          </h2>
          <p className="mt-0 mb-2 flex flex-wrap gap-x-3.5 text-sm text-muted">
            <span className="font-bold text-ink">{item.sourceName}</span>
            <span>{formatDate(item.publishedAt ?? item.collectedAt, locale)}</span>
          </p>
          {item.excerpt ? (
            <p className="mt-0 mb-2.5 text-[0.9375rem] leading-normal wrap-anywhere">{item.excerpt}</p>
          ) : null}
          {item.axes.length > 0 ? (
            <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0 text-[0.8125rem]">
              {item.axes.map((axis) => (
                <li key={axis} className="rounded bg-chip px-2 py-px">
                  {axisNames.get(axis) ?? axis}
                </li>
              ))}
            </ul>
          ) : null}
        </section>

        {open ? (
          <>
            <p className="mt-0 mb-6">{t(item.state === "retained" ? "introEdit" : "introKeep")}</p>
            <SheetForm
              mode={item.state === "retained" ? "edit" : "keep"}
              locale={locale}
              itemId={item.id}
              returnTo={returnTo}
              axes={item.packConfig.axes.map((axis) => ({ id: axis.id, name: localized(axis.name, locale) }))}
              initial={sheet ? sheetFormFromSheet(sheet) : emptySheetForm(locale)}
            />
          </>
        ) : (
          <p className="m-0 border-l-4 border-line-strong bg-surface px-3.5 py-2.5">
            {t(item.state === "discarded" ? "stateDiscarded" : "stateFiltered")}
          </p>
        )}
      </div>
    </main>
  );
}
