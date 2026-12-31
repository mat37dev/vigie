import { hasLocale } from "next-intl";
import { isItemFormat, type ItemFormat } from "@/collect/format";
import { routing } from "@/i18n/routing";

/** Largest value of the `serial` item id column. */
const MAX_ITEM_ID = 2_147_483_647;
/** Beyond this the page would be empty anyway; it keeps the offset a small number. */
const MAX_PAGE = 1_000_000;

/** The first value of a query-string entry, which is a list when the key is repeated. */
export function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** A positive integer written in plain digits that fits the item id column, or null. */
export function parseItemId(value: unknown): number | null {
  if (typeof value !== "string" || !/^[1-9]\d{0,9}$/.test(value)) {
    return null;
  }
  const id = Number(value);
  return id <= MAX_ITEM_ID ? id : null;
}

/** Item ids joined by commas, each kept once: from one to `max` valid ids, or null for anything else. */
export function parseItemIds(value: unknown, max: number): number[] | null {
  // Eleven characters hold the longest id and its comma: a huge value is refused before it is split.
  if (typeof value !== "string" || value.length > max * 11) {
    return null;
  }
  const ids = value.split(",").map(parseItemId);
  return ids.length > max || ids.includes(null) ? null : [...new Set(ids as number[])];
}

/** The id of a discard, its moment in microseconds since 1970: a positive safe integer in plain digits, or null. */
export function parseDiscardId(value: unknown): number | null {
  if (typeof value !== "string" || !/^[1-9]\d{0,15}$/.test(value)) {
    return null;
  }
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

/** A page number from the query string; anything but a plain positive integer is page 1. */
export function parsePage(value: unknown): number {
  const page = parseItemId(value);
  return page === null ? 1 : Math.min(page, MAX_PAGE);
}

/** The "my sources" toggle: on only for the exact value `1`. */
export function parseMine(value: unknown): boolean {
  return value === "1";
}

/** The "unread only" toggle: on only for the exact value `1`. */
export function parseUnread(value: unknown): boolean {
  return value === "1";
}

/** The "relayed" filter, the items another source of the pack also brought: on only for the exact value `1`. */
export function parseRelayed(value: unknown): boolean {
  return value === "1";
}

/** The format filter: one of the known formats, else no filter. */
export function parseFormat(value: unknown): ItemFormat | undefined {
  return isItemFormat(value) ? value : undefined;
}

/** The locale of a submitted form, or the default one when it is not a known locale. */
export function parseLocale(value: unknown): string {
  return typeof value === "string" && hasLocale(routing.locales, value) ? value : routing.defaultLocale;
}

/**
 * The pack to open: the requested one when it exists, else the first pack (in the order given) where the
 * member owns a source, else the first pack.
 */
export function pickPack<T extends { id: string }>(
  packs: readonly T[],
  requested: string | undefined,
  ownedPackIds: ReadonlySet<string>,
): T | undefined {
  return (
    packs.find((pack) => pack.id === requested) ?? packs.find((pack) => ownedPackIds.has(pack.id)) ?? packs[0]
  );
}

export type InboxView = {
  pack?: string;
  page?: number;
  mine?: boolean;
  unread?: boolean;
  relayed?: boolean;
  format?: ItemFormat;
  q?: string;
};

/** Path of the inbox for a locale and a view; the query string only carries what differs from the default. */
export function inboxPath(locale: string, view: InboxView = {}): string {
  const query = new URLSearchParams();
  if (view.pack) {
    query.set("pack", view.pack);
  }
  if (view.page && view.page > 1) {
    query.set("page", String(view.page));
  }
  if (view.mine) {
    query.set("mine", "1");
  }
  if (view.unread) {
    query.set("unread", "1");
  }
  if (view.relayed) {
    query.set("relayed", "1");
  }
  if (view.format) {
    query.set("format", view.format);
  }
  if (view.q) {
    query.set("q", view.q);
  }
  const suffix = query.size > 0 ? `?${query}` : "";
  return `/${locale}/app/inbox${suffix}`;
}

/** The link to render for an item URL: only `http:` and `https:` addresses qualify, anything else is null. */
export function safeHttpUrl(value: string): string | null {
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}
