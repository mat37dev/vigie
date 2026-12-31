import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/auth/session";
import { UNSORTED_RETENTION_DAYS } from "@/collect/tidy";
import { ReviewPanel } from "@/components/review-panel";
import { SheetForm } from "@/components/sheet-form";
import { pageFrame, pageTitle } from "@/components/ui";
import { getDb } from "@/db/client";
import { formatDate, formatList, localized } from "@/inbox/format";
import { firstValue, parseItemId, safeHttpUrl } from "@/inbox/params";
import { getSheetReviews, type Review } from "@/reviews/queries";
import { emptySheetForm, sheetFormFromSheet } from "@/sheets/form";
import { safeReturnTo } from "@/sheets/paths";
import { getSheet, getSheetItem } from "@/sheets/queries";

/** What the page says of an item it cannot keep. */
const CLOSED_TEXTS = { discarded: "stateDiscarded", filtered: "stateFiltered", expired: "stateExpired" } as const;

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
 * form with its sheet, to edit it or put the item back in the inbox, followed by its reviews. A discarded, filtered
 * or expired item only shows its state. This is the private area, so the item's excerpt is shown.
 */
export default async function SheetPage({ params, searchParams }: Props) {
  const { locale, id } = await params;
  const query = await searchParams;
  // Read the session before touching the database: the page is rendered at request time only.
  const user = await requireUser(locale);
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
  const closed = item.state === "new" || item.state === "retained" ? null : item.state;
  // A new item may have a sheet left by an earlier keep: the form starts from it.
  const sheet = closed === null ? await getSheet(db, item.id) : null;
  const reviews = item.state === "retained" ? await getSheetReviews(db, item.id) : null;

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
            {item.alsoSeenIn.length > 0 ? (
              <span>{t("alsoSeenIn", { sources: formatList(item.alsoSeenIn, locale) })}</span>
            ) : null}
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

        {closed === null ? (
          <>
            <p className="mt-0 mb-6">{t(item.state === "retained" ? "introEdit" : "introKeep")}</p>
            <SheetForm
              // Next.js keeps a page left in memory: another member who signs in must not find what was typed there.
              key={user.id}
              memberId={user.id}
              mode={item.state === "retained" ? "edit" : "keep"}
              locale={locale}
              itemId={item.id}
              returnTo={returnTo}
              axes={item.packConfig.axes.map((axis) => ({ id: axis.id, name: localized(axis.name, locale) }))}
              initial={sheet ? sheetFormFromSheet(sheet) : emptySheetForm(locale)}
            />
            {reviews ? (
              <ReviewSection locale={locale} itemId={item.id} userId={user.id} open={reviews.open} past={reviews.past} />
            ) : null}
          </>
        ) : (
          <p className="m-0 border-l-4 border-line-strong bg-surface px-3.5 py-2.5">
            {t(CLOSED_TEXTS[closed], { days: UNSORTED_RETENTION_DAYS })}
          </p>
        )}
      </div>
    </main>
  );
}

type ReviewSectionProps = { locale: string; itemId: number; userId: string; open: Review | null; past: Review[] };

/**
 * The reviews of a retained item's sheet, under its form: what can be done with the open request, if any, then
 * the answered requests, newest first.
 */
async function ReviewSection({ locale, itemId, userId, open, past }: ReviewSectionProps) {
  const t = await getTranslations({ locale, namespace: "Review" });
  const date = (value: Date) => formatDate(value, locale);

  return (
    <section aria-labelledby="review-title" className="mt-12 border-t border-line pt-8">
      <h2 id="review-title" className="mt-0 mb-2 text-[1.875rem]">
        {t("title")}
      </h2>
      <p className="mt-0 mb-5 text-muted">{t("intro")}</p>
      <ReviewPanel
        locale={locale}
        itemId={itemId}
        open={
          open === null
            ? null
            : {
                id: open.id,
                mine: open.requestedBy === userId,
                requesterName: open.requesterName,
                dateLabel: date(open.requestedAt),
                note: open.requestNote,
              }
        }
      />
      {past.length > 0 ? (
        <>
          <h3 className="mt-8 mb-3 text-[1.375rem]">{t("history")}</h3>
          <ol data-review-history className="m-0 list-none border-t border-line p-0">
            {past.map((entry) => (
              <li key={entry.id} className="border-b border-line py-4">
                <p className="m-0 text-sm text-muted">
                  {entry.requesterName === null
                    ? t("historyRequestedUnknown", { date: date(entry.requestedAt) })
                    : t("historyRequested", { name: entry.requesterName, date: date(entry.requestedAt) })}
                </p>
                {entry.requestNote ? (
                  <p className="mt-1 mb-0 whitespace-pre-line wrap-anywhere">{entry.requestNote}</p>
                ) : null}
                {entry.answeredAt ? (
                  <div className="mt-3 border-l-4 border-line-strong pl-3.5">
                    <p className="m-0 text-sm font-bold">
                      {entry.answererName === null
                        ? t("historyAnsweredUnknown", { date: date(entry.answeredAt) })
                        : t("historyAnswered", { name: entry.answererName, date: date(entry.answeredAt) })}
                    </p>
                    {entry.answerNote ? (
                      <p className="mt-1 mb-0 whitespace-pre-line wrap-anywhere">{entry.answerNote}</p>
                    ) : null}
                  </div>
                ) : null}
              </li>
            ))}
          </ol>
        </>
      ) : null}
    </section>
  );
}
