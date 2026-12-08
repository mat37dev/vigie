import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { requireUser } from "@/auth/session";
import { ItemRow } from "@/components/item-row";
import { getDb } from "@/db/client";
import { formatDate, localized } from "@/inbox/format";
import { firstValue, inboxPath, parseItemId, parseMine, parsePage } from "@/inbox/params";
import { INBOX_PAGE_SIZE, listInbox, listPacks } from "@/inbox/queries";
import { discard, restore } from "./actions";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function InboxPage({ params, searchParams }: Props) {
  const { locale } = await params;
  const query = await searchParams;
  // Read the session before touching the database: the page is rendered at request time only.
  const user = await requireUser(locale);
  const t = await getTranslations({ locale, namespace: "Inbox" });
  const db = getDb();

  const packs = await listPacks(db);
  // An unknown or missing `pack` value falls back to the first pack.
  const requested = firstValue(query.pack);
  const pack = packs.find((candidate) => candidate.id === requested) ?? packs[0];
  const page = parsePage(firstValue(query.page));
  const mine = parseMine(firstValue(query.mine));
  const undo = parseItemId(firstValue(query.undo));

  if (!pack) {
    return (
      <main className="main main-app">
        <h1>{t("title")}</h1>
        <p>{t("noPacks")}</p>
      </main>
    );
  }

  const { items, total } = await listInbox(db, {
    packId: pack.id,
    ownerHandle: mine ? user.handle : undefined,
    page,
  });
  const lastPage = Math.max(1, Math.ceil(total / INBOX_PAGE_SIZE));
  const axisNames = new Map(pack.config.axes.map((axis) => [axis.id, localized(axis.name, locale)]));
  const view = { pack: pack.id, mine };

  return (
    <main className="main main-app">
      <h1>{t("title")}</h1>

      <nav className="tabs" aria-label={t("packs")}>
        {packs.map((candidate) => (
          <Link
            key={candidate.id}
            href={inboxPath(locale, { pack: candidate.id, mine })}
            aria-current={candidate.id === pack.id ? "page" : undefined}
          >
            {localized(candidate.config.name, locale)}
          </Link>
        ))}
      </nav>

      <nav className="tabs tabs-small" aria-label={t("scope")}>
        <Link href={inboxPath(locale, { pack: pack.id })} aria-current={mine ? undefined : "true"}>
          {t("allSources")}
        </Link>
        <Link href={inboxPath(locale, { pack: pack.id, mine: true })} aria-current={mine ? "true" : undefined}>
          {t("mySources")}
        </Link>
      </nav>

      {undo ? (
        <form action={restore} className="notice" role="status">
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="item" value={undo} />
          <input type="hidden" name="pack" value={pack.id} />
          <input type="hidden" name="page" value={page} />
          <input type="hidden" name="mine" value={mine ? "1" : "0"} />
          <span>{t("discarded")}</span>
          <button type="submit">{t("undo")}</button>
        </form>
      ) : null}

      <p className="count">{t("count", { count: total })}</p>

      {items.length > 0 ? (
        <ul className="items">
          {items.map((item) => (
            <ItemRow
              key={item.id}
              title={item.title}
              url={item.url}
              sourceName={item.sourceName}
              dateLabel={formatDate(item.publishedAt ?? item.collectedAt, locale)}
              excerpt={item.excerpt}
              axes={item.axes.map((axis) => axisNames.get(axis) ?? axis)}
            >
              <form action={discard} className="item-actions">
                <input type="hidden" name="locale" value={locale} />
                <input type="hidden" name="item" value={item.id} />
                <input type="hidden" name="pack" value={pack.id} />
                <input type="hidden" name="page" value={page} />
                <input type="hidden" name="mine" value={mine ? "1" : "0"} />
                <button type="submit">{t("discard")}</button>
              </form>
            </ItemRow>
          ))}
        </ul>
      ) : total > 0 ? (
        <p>
          <Link href={inboxPath(locale, { ...view, page: lastPage })}>{t("lastPage")}</Link>
        </p>
      ) : null}

      {lastPage > 1 ? (
        <nav className="pagination" aria-label={t("pagination")}>
          {page > 1 ? (
            <Link href={inboxPath(locale, { ...view, page: Math.min(page - 1, lastPage) })} rel="prev">
              {t("previous")}
            </Link>
          ) : (
            <span />
          )}
          <span>{t("pageOf", { page: Math.min(page, lastPage), total: lastPage })}</span>
          {page < lastPage ? (
            <Link href={inboxPath(locale, { ...view, page: page + 1 })} rel="next">
              {t("next")}
            </Link>
          ) : (
            <span />
          )}
        </nav>
      ) : null}
    </main>
  );
}
