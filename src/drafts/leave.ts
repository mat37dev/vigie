/* When a click or a key press on a form's page leaves it, or saves it. */

type Held = { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean };

/** Whether two addresses are the same page: only the part after `#` may differ. */
export function samePage(one: string, other: string): boolean {
  const [a, b] = [new URL(one), new URL(other)];
  return a.origin === b.origin && a.pathname === b.pathname && a.search === b.search;
}

/**
 * Whether a click on a link replaces this page by another one of the site, without the page being unloaded. A link to
 * another site unloads it: the browser then asks by itself (`beforeunload`).
 */
export function leavesPage(
  link: { href: string; target: string; download: boolean },
  click: Held & { button: number },
  current: string,
): boolean {
  if (click.button !== 0 || click.ctrlKey || click.metaKey || click.shiftKey || click.altKey) {
    return false;
  }
  if (link.download || (link.target !== "" && link.target !== "_self")) {
    return false;
  }
  return URL.canParse(link.href) && new URL(link.href).origin === new URL(current).origin && !samePage(link.href, current);
}

/** Ctrl+S, or Cmd+S on a Mac. With Alt it is not: AltGr+S writes a letter on some keyboards. */
export function isSaveShortcut(event: Held & { key: string }): boolean {
  return (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "s";
}
