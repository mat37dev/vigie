"use client";

import type { MouseEvent, ReactNode } from "react";

/** What to send when the member opens the item: a server action and the form values it reads. */
export type OpenAction = {
  action: (formData: FormData) => Promise<void>;
  itemId: number;
  locale: string;
};

type Props = {
  href: string;
  className?: string;
  /** Sent when the link is opened, by a click or a middle click. Without it the link is a plain link. */
  onOpen?: OpenAction;
  children: ReactNode;
};

/**
 * The title link of an inbox item. It opens the article in a new tab, as before, and also tells the server
 * that the member opened it. The request does not hold up the navigation; if it fails, the item simply stays
 * unread and the member can mark it by hand.
 */
export function ItemLink({ href, className, onOpen, children }: Props) {
  function send() {
    if (!onOpen) {
      return;
    }
    const formData = new FormData();
    formData.set("locale", onOpen.locale);
    formData.set("item", String(onOpen.itemId));
    onOpen.action(formData).catch(() => undefined);
  }

  function onAuxClick(event: MouseEvent<HTMLAnchorElement>) {
    // Only the middle button opens the link; a right click shows the menu.
    if (event.button === 1) {
      send();
    }
  }

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      data-item-title-link
      className={className}
      onClick={send}
      onAuxClick={onAuxClick}
    >
      {children}
    </a>
  );
}
