import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { cookies } from "next/headers";
import Link from "next/link";
import { requireUser } from "@/auth/session";
import { UNSORTED_RETENTION_DAYS } from "@/collect/tidy";
import { SignOutFailed } from "@/components/sign-out-failed";
import { DiscardSource } from "@/components/discard-source";
import { InboxFocus } from "@/components/inbox-focus";
import { InboxSelection, SelectItem } from "@/components/inbox-selection";
import { InboxShortcuts } from "@/components/inbox-shortcuts";
import { ItemRow } from "@/components/item-row";
import { LastPageLink, Pagination } from "@/components/pagination";
import { SearchForm } from "@/components/search-form";
import { UndoBar, type UndoOffer } from "@/components/undo-bar";
import {
  button,
  buttonPrimary,
  pageFrame,
  pageTitle,
  tab,
  textButton,
  toggleDivider,
  toggleGroup,
  toggleLink,
} from "@/components/ui";
import { getDb } from "@/db/client";
import { formatDate, formatList, localized } from "@/inbox/format";
import { ITEM_FORMATS } from "@/collect/format";
import {
  firstValue,
  inboxPath,
  parseFormat,
  parseMine,
  parsePage,
  parseRelayed,
  parseUnread,
  pickPack,
} from "@/inbox/params";
import { parseSearch } from "@/inbox/search";
import {
  INBOX_PAGE_SIZE,
  lastDiscard,
  lastReadBatch,
  listInbox,
  listOwnedPackIds,
  listPacks,
  undoWindowStart,
} from "@/inbox/queries";
import { DISCARD_REASONS, type DiscardReason } from "@/inbox/reasons";
import { parseClosedKeys, UNDO_DISMISSED_COOKIE, type Undoable, undoKey } from "@/inbox/undo";
import { addPath, type AddedNotice, parseAddedNotice } from "@/manual/paths";
import { sheetPath } from "@/sheets/paths";
import { discard, markRead, markShownRead, markUnread } from "./actions";

/** What the inbox says once a link is added by hand. */
const ADDED_TEXTS = { added: "added", promoted: "addedPromoted", revived: "addedRevived" } as const satisfies Record<AddedNotice, string>;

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
  const formatWord = await getTranslations({ locale, namespace: "Formats" });
  const formatWords = await getTranslations({ locale, namespace: "FormatsPlural" });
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
  const relayed = parseRelayed(firstValue(query.relayed));
  const format = parseFormat(firstValue(query.format));
  const search = parseSearch(firstValue(query.q));
  const signOutFailed = firstValue(query.signout) === "failed";
  const added = parseAddedNotice(firstValue(query.added));

  if (!pack) {
    return (
      <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
        <h1 className={pageTitle}>{t("title")}</h1>
        {signOutFailed ? <SignOutFailed message={t("signOutFailed")} /> : null}
        <p>{t("noPacks")}</p>
      </main>
    );
  }

  const since = undoWindowStart();
  const [{ items, total, unread, shown, formats }, discarded, readBatch, cookieStore] = await Promise.all([
    listInbox(db, {
      packId: pack.id,
      ownerHandle: mine ? user.handle : undefined,
      page,
      readerId: user.id,
      unreadOnly,
      relayedOnly: relayed,
      search,
      format,
    }),
    lastDiscard(db, { packId: pack.id, userId: user.id, since }),
    lastReadBatch(db, { packId: pack.id, userId: user.id, since }),
    cookies(),
  ]);
  // One undo bar at a time: the latest of the last discard and the last "Mark these as read".
  const undoable: Undoable | null =
    readBatch && (!discarded || readBatch.at >= discarded.at)
      ? { kind: "read", ...readBatch }
      : discarded
        ? { kind: "discard", ...discarded }
        : null;
  const reasonWord = await getTranslations({ locale, namespace: "DiscardReasons" });
  const reasonWords = Object.fromEntries(DISCARD_REASONS.map((reason) => [reason, reasonWord(reason)])) as Record<DiscardReason, string>;
  const discardMessage = (discard: { count: number; title: string; reason: DiscardReason | null }) => {
    const { count, title } = discard;
    if (discard.reason === null) {
      return count > 1 ? t("discardedMany", { count }) : t("discarded", { title });
    }
    const reason = reasonWords[discard.reason].toLocaleLowerCase(locale);
    return count > 1 ? t("discardedManyReason", { count, reason }) : t("discardedReason", { title, reason });
  };
  const undoOffer: UndoOffer | null = undoable && {
    kind: undoable.kind,
    id: undoable.id,
    key: undoKey(undoable),
    message:
      undoable.kind === "read"
        ? t("markedShownRead", { count: undoable.count })
        : discardMessage(undoable),
    itemId: undoable.kind === "discard" ? undoable.itemId : undefined,
    reason: undoable.kind === "discard" ? undoable.reason : undefined,
  };
  const anyUnreadShown = items.some((item) => !item.read);
  // The pages follow what is shown: every item to triage or only the unread ones, within the search if any.
  const lastPage = Math.max(1, Math.ceil(shown / INBOX_PAGE_SIZE));
  const axisNames = new Map(pack.config.axes.map((axis) => [axis.id, localized(axis.name, locale)]));
  const view = { pack: pack.id, mine, unread: unreadOnly, relayed, format, q: search };
  // The format filter lists the formats of the view (the chosen one even when it has none left), in a fixed
  // order, and only when there is a choice to make.
  const formatChoices = ITEM_FORMATS.filter((kind) => (formats[kind] ?? 0) > 0 || kind === format);
  const viewSize = Object.values(formats).reduce((sum, count) => sum + (count ?? 0), 0);
  // The sheet page comes back to this exact view once the item is kept.
  const here = inboxPath(locale, { ...view, page });

  return (
    <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
      <div className="mb-5 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-3">
        <h1 className={pageTitle}>{t("title")}</h1>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <p className="m-0 text-muted tabular-nums">
            {total === 0 ? t("count", { count: 0 }) : t("countUnread", { count: total, unread })}
          </p>
          <Link href={addPath(locale, pack.id, here)} className={button}>
            {t("addLink")}
          </Link>
        </div>
      </div>
      {signOutFailed ? <SignOutFailed message={t("signOutFailed")} /> : null}
      {added ? (
        <p role="status" className="mt-0 mb-4 border-l-4 border-ok bg-surface px-3.5 py-2.5">
          {t(ADDED_TEXTS[added], { days: UNSORTED_RETENTION_DAYS })}
        </p>
      ) : null}

      <nav className="mb-4 flex flex-wrap gap-x-7 border-b border-line" aria-label={t("packs")}>
        {packs.map((candidate) => (
          <Link
            key={candidate.id}
            href={inboxPath(locale, { pack: candidate.id, mine, unread: unreadOnly, relayed, format, q: search })}
            aria-current={candidate.id === pack.id ? "page" : undefined}
            className={tab}
          >
            {localized(candidate.config.name, locale)}
          </Link>
        ))}
      </nav>

      <SearchForm
        action={`/${locale}/app/inbox`}
        hidden={{
          pack: pack.id,
          mine: mine ? "1" : undefined,
          unread: unreadOnly ? "1" : undefined,
          relayed: relayed ? "1" : undefined,
          format,
        }}
        value={search}
        labels={{ label: t("search"), submit: t("searchSubmit") }}
      />

      <div className="mb-2 flex flex-wrap gap-3">
        <nav className={toggleGroup} aria-label={t("scope")}>
          <Link
            href={inboxPath(locale, { ...view, mine: false, page: undefined })}
            aria-current={mine ? undefined : "true"}
            className={toggleLink}
          >
            {t("allSources")}
          </Link>
          <Link
            href={inboxPath(locale, { ...view, mine: true, page: undefined })}
            aria-current={mine ? "true" : undefined}
            className={`${toggleLink} ${toggleDivider}`}
          >
            {t("mySources")}
          </Link>
        </nav>
        <nav className={toggleGroup} aria-label={t("readFilter")}>
          <Link
            href={inboxPath(locale, { ...view, unread: false, page: undefined })}
            aria-current={unreadOnly ? undefined : "true"}
            className={toggleLink}
          >
            {t("allItems")}
          </Link>
          <Link
            href={inboxPath(locale, { ...view, unread: true, page: undefined })}
            aria-current={unreadOnly ? "true" : undefined}
            className={`${toggleLink} ${toggleDivider}`}
          >
            {t("unreadOnly")}
          </Link>
        </nav>
        <nav className={toggleGroup} aria-label={t("relayFilter")}>
          <Link
            href={inboxPath(locale, { ...view, relayed: false, page: undefined })}
            aria-current={relayed ? undefined : "true"}
            className={toggleLink}
          >
            {t("allItems")}
          </Link>
          <Link
            href={inboxPath(locale, { ...view, relayed: true, page: undefined })}
            aria-current={relayed ? "true" : undefined}
            className={`${toggleLink} ${toggleDivider}`}
          >
            {t("relayedOnly")}
          </Link>
        </nav>
        {formatChoices.length > 1 || format ? (
          // Up to seven choices: on a phone the group scrolls sideways rather than squeezing the words.
          <nav className={`${toggleGroup} max-w-full overflow-x-auto`} aria-label={t("formatFilter")} data-format-filter>
            <Link
              href={inboxPath(locale, { ...view, format: undefined, page: undefined })}
              aria-current={format ? undefined : "true"}
              className={`${toggleLink} shrink-0 whitespace-nowrap`}
            >
              {t("formatOption", { label: t("allFormats"), count: viewSize })}
            </Link>
            {formatChoices.map((kind) => (
              <Link
                key={kind}
                href={inboxPath(locale, { ...view, format: kind, page: undefined })}
                aria-current={format === kind ? "true" : undefined}
                className={`${toggleLink} ${toggleDivider} shrink-0 whitespace-nowrap`}
              >
                {t("formatOption", { label: formatWords(kind), count: formats[kind] ?? 0 })}
              </Link>
            ))}
          </nav>
        ) : null}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 sm:ml-auto">
          <InboxShortcuts
            lastDiscard={undoable?.kind === "discard" ? { key: undoKey(undoable), itemId: undoable.itemId } : null}
          />
          {anyUnreadShown ? (
          // Sends the ids of the items on this page: the action never reaches past what the member sees.
          <form action={markShownRead} className="m-0">
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="pack" value={pack.id} />
            {mine ? <input type="hidden" name="mine" value="1" /> : null}
            {items.map((item) => (
              <input key={item.id} type="hidden" name="item" value={item.id} />
            ))}
            <button type="submit" className={button}>
              {t("markShownRead")}
            </button>
          </form>
          ) : null}
        </div>
      </div>

      {search ? (
        <p role="status" className="mt-3 mb-1">
          {t("results", { count: shown, q: search })}{" "}
          <Link href={inboxPath(locale, { ...view, q: undefined })}>{t("clearSearch")}</Link>
        </p>
      ) : null}

      {items.length > 0 ? (
        // The key ties the selection to this page of this view: another one starts from an empty selection.
        <InboxSelection key={here} locale={locale} packId={pack.id} itemIds={items.map((item) => item.id)}>
          <ul className="m-0 list-none p-0">
            {items.map((item) => (
              <ItemRow
                key={item.id}
                title={item.title}
                url={item.url}
                sourceName={item.sourceName}
                format={{ kind: item.format, label: formatWord(item.format) }}
                dateLabel={formatDate(item.publishedAt ?? item.collectedAt, locale)}
                excerpt={item.excerpt}
                axes={item.axes.map((axis) => axisNames.get(axis) ?? axis)}
                alsoSeenIn={
                  item.alsoSeenIn.length > 0
                    ? t("alsoSeenIn", { sources: formatList(item.alsoSeenIn, locale) })
                    : undefined
                }
                read={item.read}
                unreadLabel={t("unreadLabel")}
                onOpen={{ action: markRead, itemId: item.id, locale }}
                itemId={item.id}
                leading={<SelectItem itemId={item.id} label={t("selectItem", { title: item.title })} />}
              >
                <div className="flex flex-col items-end gap-1 max-sm:flex-row max-sm:flex-wrap max-sm:items-center max-sm:gap-x-4">
                  <div className="flex gap-2">
                    <Link
                      href={sheetPath(locale, item.id, here)}
                      data-shortcut="keep"
                      className={buttonPrimary}
                      aria-label={t("keepItem", { title: item.title })}
                    >
                      {t("keep")}
                    </Link>
                    <form action={discard} className="m-0">
                      <input type="hidden" name="locale" value={locale} />
                      <input type="hidden" name="item" value={item.id} />
                      <button
                        type="submit"
                        data-shortcut="discard"
                        className={button}
                        aria-label={t("discardItem", { title: item.title })}
                      >
                        {t("discard")}
                      </button>
                    </form>
                  </div>
                  <form action={item.read ? markUnread : markRead} className="m-0">
                    <input type="hidden" name="locale" value={locale} />
                    <input type="hidden" name="item" value={item.id} />
                    <button
                      type="submit"
                      data-shortcut="read"
                      className={textButton}
                      aria-label={t(item.read ? "markUnreadItem" : "markReadItem", { title: item.title })}
                    >
                      {t(item.read ? "markUnread" : "markRead")}
                    </button>
                  </form>
                  {item.manual ? null : (
                    <DiscardSource
                      locale={locale}
                      packId={pack.id}
                      sourceId={item.sourceId}
                      sourceName={item.sourceName}
                      itemId={item.id}
                    />
                  )}
                </div>
              </ItemRow>
            ))}
          </ul>
        </InboxSelection>
      ) : shown > 0 ? (
        <LastPageLink locale={locale} href={inboxPath(locale, { ...view, page: lastPage })} />
      ) : format && total > 0 && !search ? (
        <p>
          {t("noFormat")} <Link href={inboxPath(locale, { ...view, format: undefined })}>{t("showAll")}</Link>
        </p>
      ) : relayed && total > 0 && !search ? (
        <p>
          {t("noRelayed")} <Link href={inboxPath(locale, { ...view, relayed: false })}>{t("showAll")}</Link>
        </p>
      ) : unreadOnly && total > 0 && !search ? (
        <p>
          {t("allRead")} <Link href={inboxPath(locale, { pack: pack.id, mine })}>{t("showAll")}</Link>
        </p>
      ) : null}

      <Pagination
        locale={locale}
        page={page}
        lastPage={lastPage}
        pathFor={(target) => inboxPath(locale, { ...view, page: target })}
      />

      <InboxFocus itemIds={items.map((item) => item.id)} />
      <UndoBar
        locale={locale}
        offer={undoOffer}
        closedKeys={parseClosedKeys(cookieStore.get(UNDO_DISMISSED_COOKIE)?.value)}
        labels={{ undo: t("undo"), close: t("closeUndo"), stale: t("undoStale"), reasons: { group: reasonWord("group"), ...reasonWords } }}
      />
    </main>
  );
}
