import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { requireUser } from "@/auth/session";
import { ItemRow } from "@/components/item-row";
import { button, buttonPrimary, pageFrame, pageTitle } from "@/components/ui";
import { getDb } from "@/db/client";
import { formatDate, localized } from "@/inbox/format";
import { firstValue, inboxPath, parseMine, parsePage, parseUnread, pickPack } from "@/inbox/params";
import {
  INBOX_PAGE_SIZE,
  lastDiscard,
  listInbox,
  listOwnedPackIds,
  listPacks,
  undoWindowStart,
} from "@/inbox/queries";
import { sheetPath } from "@/sheets/paths";
import { discard, markRead, markUnread, restore } from "./actions";

/** A pack tab; the current one is marked in yellow like the header. */
const packTab =
  "relative inline-flex min-h-11 items-center text-lg text-muted no-underline hover:text-ink aria-[current=page]:font-bold aria-[current=page]:text-ink aria-[current=page]:after:absolute aria-[current=page]:after:inset-x-0 aria-[current=page]:after:-bottom-px aria-[current=page]:after:h-1 aria-[current=page]:after:bg-signal";

/** One of the two scope choices. */
const scopeLink =
  "inline-flex min-h-10 items-center px-3.5 text-[0.9375rem] text-ink no-underline hover:bg-hover aria-[current=true]:bg-ink aria-[current=true]:font-bold aria-[current=true]:text-paper focus-visible:-outline-offset-3";

/** A pair of choices side by side. */
const toggleGroup = "inline-flex overflow-hidden rounded-lg border-[1.5px] border-line-strong";

/** The read button: quieter than the discard button, as it changes nothing for the other member. */
const readToggle =
  "inline-flex min-h-10 cursor-pointer items-center border-0 bg-transparent p-0 text-sm text-muted underline underline-offset-[0.15em] hover:text-ink";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Pick<Props, "params">): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Inbox" });
  return { title: t("title") };
}

export default async function InboxPage({ params, searchParams }: Props) {
  const { locale } = await params;
  const query = await searchParams;
  // Read the session before touching the database: the page is rendered at request time only.
  const user = await requireUser(locale);
  const t = await getTranslations({ locale, namespace: "Inbox" });
  const db = getDb();

  const packs = await listPacks(db);
  // An unknown or missing `pack` value opens the first pack where the member owns a source, else the first.
  const requested = firstValue(query.pack);
  const requestedKnown = packs.some((candidate) => candidate.id === requested);
  const owned = requestedKnown ? new Set<string>() : await listOwnedPackIds(db, user.handle);
  const pack = pickPack(packs, requested, owned);
  const page = parsePage(firstValue(query.page));
  const mine = parseMine(firstValue(query.mine));
  const unreadOnly = parseUnread(firstValue(query.unread));
  const signOutFailed = firstValue(query.signout) === "failed";

  if (!pack) {
    return (
      <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
        <h1 className={pageTitle}>{t("title")}</h1>
        {signOutFailed ? <SignOutFailed message={t("signOutFailed")} /> : null}
        <p>{t("noPacks")}</p>
      </main>
    );
  }

  const [{ items, total, unread }, undoable] = await Promise.all([
    listInbox(db, {
      packId: pack.id,
      ownerHandle: mine ? user.handle : undefined,
      page,
      readerId: user.id,
      unreadOnly,
    }),
    lastDiscard(db, { packId: pack.id, userId: user.id, since: undoWindowStart() }),
  ]);
  // The pages follow what is shown: every item to triage, or only the unread ones.
  const shown = unreadOnly ? unread : total;
  const lastPage = Math.max(1, Math.ceil(shown / INBOX_PAGE_SIZE));
  const axisNames = new Map(pack.config.axes.map((axis) => [axis.id, localized(axis.name, locale)]));
  const view = { pack: pack.id, mine, unread: unreadOnly };
  // The sheet page comes back to this exact view once the item is kept.
  const here = inboxPath(locale, { ...view, page });

  return (
    <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
      <div className="mb-5 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h1 className={pageTitle}>{t("title")}</h1>
        <p className="m-0 text-muted tabular-nums">
          {total === 0 ? t("count", { count: 0 }) : t("countUnread", { count: total, unread })}
        </p>
      </div>
      {signOutFailed ? <SignOutFailed message={t("signOutFailed")} /> : null}

      <nav className="mb-4 flex flex-wrap gap-x-7 border-b border-line" aria-label={t("packs")}>
        {packs.map((candidate) => (
          <Link
            key={candidate.id}
            href={inboxPath(locale, { pack: candidate.id, mine, unread: unreadOnly })}
            aria-current={candidate.id === pack.id ? "page" : undefined}
            className={packTab}
          >
            {localized(candidate.config.name, locale)}
          </Link>
        ))}
      </nav>

      <div className="mb-2 flex flex-wrap gap-3">
        <nav className={toggleGroup} aria-label={t("scope")}>
          <Link
            href={inboxPath(locale, { pack: pack.id, unread: unreadOnly })}
            aria-current={mine ? undefined : "true"}
            className={scopeLink}
          >
            {t("allSources")}
          </Link>
          <Link
            href={inboxPath(locale, { pack: pack.id, mine: true, unread: unreadOnly })}
            aria-current={mine ? "true" : undefined}
            className={`${scopeLink} border-l-[1.5px] border-line-strong`}
          >
            {t("mySources")}
          </Link>
        </nav>
        <nav className={toggleGroup} aria-label={t("readFilter")}>
          <Link
            href={inboxPath(locale, { pack: pack.id, mine })}
            aria-current={unreadOnly ? undefined : "true"}
            className={scopeLink}
          >
            {t("allItems")}
          </Link>
          <Link
            href={inboxPath(locale, { pack: pack.id, mine, unread: true })}
            aria-current={unreadOnly ? "true" : undefined}
            className={`${scopeLink} border-l-[1.5px] border-line-strong`}
          >
            {t("unreadOnly")}
          </Link>
        </nav>
      </div>

      {items.length > 0 ? (
        <ul className="m-0 list-none p-0">
          {items.map((item) => (
            <ItemRow
              key={item.id}
              title={item.title}
              url={item.url}
              sourceName={item.sourceName}
              dateLabel={formatDate(item.publishedAt ?? item.collectedAt, locale)}
              excerpt={item.excerpt}
              axes={item.axes.map((axis) => axisNames.get(axis) ?? axis)}
              read={item.read}
              unreadLabel={t("unreadLabel")}
              onOpen={{ action: markRead, itemId: item.id, locale }}
            >
              <div className="flex flex-col items-end gap-1 max-sm:flex-row max-sm:flex-wrap max-sm:items-center max-sm:gap-x-4">
                <div className="flex gap-2">
                  <Link
                    href={sheetPath(locale, item.id, here)}
                    className={buttonPrimary}
                    aria-label={t("keepItem", { title: item.title })}
                  >
                    {t("keep")}
                  </Link>
                  <form action={discard} className="m-0">
                    <input type="hidden" name="locale" value={locale} />
                    <input type="hidden" name="item" value={item.id} />
                    <button type="submit" className={button} aria-label={t("discardItem", { title: item.title })}>
                      {t("discard")}
                    </button>
                  </form>
                </div>
                <form action={item.read ? markUnread : markRead} className="m-0">
                  <input type="hidden" name="locale" value={locale} />
                  <input type="hidden" name="item" value={item.id} />
                  <button
                    type="submit"
                    className={readToggle}
                    aria-label={t(item.read ? "markUnreadItem" : "markReadItem", { title: item.title })}
                  >
                    {t(item.read ? "markUnread" : "markRead")}
                  </button>
                </form>
              </div>
            </ItemRow>
          ))}
        </ul>
      ) : shown > 0 ? (
        <p>
          <Link href={inboxPath(locale, { ...view, page: lastPage })}>{t("lastPage")}</Link>
        </p>
      ) : unreadOnly && total > 0 ? (
        <p>
          {t("allRead")} <Link href={inboxPath(locale, { pack: pack.id, mine })}>{t("showAll")}</Link>
        </p>
      ) : null}

      {lastPage > 1 ? (
        <nav className="mt-6 flex items-center justify-between gap-4 text-muted tabular-nums" aria-label={t("pagination")}>
          {page > 1 ? (
            <Link href={inboxPath(locale, { ...view, page: Math.min(page - 1, lastPage) })} rel="prev" className={button}>
              {t("previous")}
            </Link>
          ) : (
            <span />
          )}
          <span>{t("pageOf", { page: Math.min(page, lastPage), total: lastPage })}</span>
          {page < lastPage ? (
            <Link href={inboxPath(locale, { ...view, page: page + 1 })} rel="next" className={button}>
              {t("next")}
            </Link>
          ) : (
            <span />
          )}
        </nav>
      ) : null}

      {undoable ? (
        <form
          action={restore}
          data-undo-bar
          className="fixed inset-x-0 bottom-0 mx-auto flex max-w-page items-center gap-4 bg-ink px-6 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] text-paper max-sm:px-4"
        >
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="item" value={undoable.id} />
          <p role="status" className="m-0 min-w-0 flex-1 truncate">
            {t("discarded", { title: undoable.title })}
          </p>
          <button type="submit" className={buttonPrimary}>
            {t("undo")}
          </button>
        </form>
      ) : null}
    </main>
  );
}

function SignOutFailed({ message }: { message: string }) {
  return (
    <p role="alert" className="m-0 border-l-4 border-error bg-surface px-3.5 py-2.5 font-bold text-error">
      {message}
    </p>
  );
}
