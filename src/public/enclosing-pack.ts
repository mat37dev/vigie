/**
 * The news page of the pack that a page of a pack belongs to, from the address of the latter. Null outside of the
 * packs, and on the news page itself. The error page runs in the browser, so this module imports nothing.
 */
export function enclosingPackPath(pathname: string): string | null {
  const [, locale, section, packId, page] = pathname.split("/");
  return section === "packs" && packId && page ? `/${locale}/packs/${packId}` : null;
}
