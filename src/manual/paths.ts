import { inboxPath } from "@/inbox/params";
import { safeReturnTo } from "@/sheets/paths";

/** The value of the inbox's `added` query parameter: a confirmation, and whether a filtered or expired item was brought in. */
export type AddedNotice = "added" | "promoted" | "revived";

/** The page that adds an item by hand, for a pack, coming back to `returnTo`. */
export function addPath(locale: string, pack: string, returnTo: string): string {
  return `/${locale}/app/add?${new URLSearchParams({ pack, returnTo: safeReturnTo(returnTo, locale) })}`;
}

/**
 * Where to go once an item is added: `returnTo`, made to show the new item. An inbox address is opened on the
 * pack the item went to, on its first page and with every source, keeping the unread toggle: the new item is
 * unread, the most recent of the pack, and belongs to no member's sources. The `added` parameter makes the
 * inbox confirm the addition.
 */
export function afterAddPath(returnTo: unknown, locale: string, pack: string, notice: AddedNotice): string {
  const back = safeReturnTo(returnTo, locale);
  const parsed = new URL(back, "https://vigie.invalid");
  const target =
    parsed.pathname === `/${locale}/app/inbox`
      ? inboxPath(locale, { pack, unread: parsed.searchParams.get("unread") === "1" })
      : back;
  return `${target}${target.includes("?") ? "&" : "?"}added=${notice}`;
}

/** The `added` parameter of the inbox, or null. */
export function parseAddedNotice(value: unknown): AddedNotice | null {
  return value === "added" || value === "promoted" || value === "revived" ? value : null;
}
