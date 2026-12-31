import type { ReactNode } from "react";
import { safeHttpUrl } from "@/inbox/params";
import type { ItemFormat } from "@/collect/format";
import { FormatBadge } from "./format-badge";
import { ItemLink, type OpenAction } from "./item-link";

export type ItemRowProps = {
  title: string;
  url: string;
  sourceName: string;
  dateLabel: string;
  /** What kind of content it is, with its word in the page language, such as "Video". */
  format?: { kind: ItemFormat; label: string };
  excerpt: string;
  /** Display names of the axes the item matched. */
  axes: string[];
  /** "Also seen in: …", when other sources of the pack brought the same link. */
  alsoSeenIn?: string;
  /** Whether the member looking at the inbox has read the item. */
  read: boolean;
  /** Announced to screen readers before the title of an unread item, punctuation included, such as "Unread:". */
  unreadLabel: string;
  /** Marks the item read when the member opens it from its title. */
  onOpen?: OpenAction;
  /**
   * The item id, for the keyboard shortcuts: the row can then take the focus (outlined, and named by its
   * title for screen readers) and the shortcuts find its controls.
   */
  itemId?: number;
  /** Shown before the content, such as the box that selects the item. */
  leading?: ReactNode;
  /** Controls shown beside the item (under it on phones), such as the discard button. */
  children?: ReactNode;
};

/**
 * One item of the inbox. It takes plain strings only, so it needs no translation context. Every value is
 * rendered as text, and only an http(s) address becomes a link.
 *
 * Items form a list to scan, not cards: the content runs down the left column and the controls sit on the
 * right, so the eye moves from title to title. An unread item has a yellow dot and a bold title; a read one
 * steps back in grey.
 */
export function ItemRow({
  title,
  url,
  sourceName,
  dateLabel,
  format,
  excerpt,
  axes,
  alsoSeenIn,
  read,
  unreadLabel,
  onOpen,
  itemId,
  leading,
  children,
}: ItemRowProps) {
  const href = safeHttpUrl(url);
  const titleId = itemId === undefined ? undefined : `item-title-${itemId}`;

  return (
    <li
      data-read={read ? "true" : "false"}
      data-item-row={itemId === undefined ? undefined : itemId}
      tabIndex={itemId === undefined ? undefined : -1}
      aria-labelledby={titleId}
      className={`grid scroll-mt-24 scroll-mb-32 max-sm:scroll-mt-28 max-sm:scroll-mb-48 border-b border-line py-5 focus:outline-3 focus:outline-offset-4 focus:outline-focus ${
        leading
          ? "grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3 max-sm:grid-cols-[auto_minmax(0,1fr)]"
          : "grid-cols-[minmax(0,1fr)_auto] gap-x-6 max-sm:grid-cols-1"
      }`}
    >
      {leading}
      <div className="min-w-0">
        <h2
          id={titleId}
          className={`mt-0 mb-1 max-w-measure font-sans text-[1.1875rem] leading-[1.3] tracking-normal wrap-anywhere ${
            read ? "font-normal text-muted" : "font-bold text-ink"
          }`}
        >
          {read ? null : (
            <>
              <span
                aria-hidden="true"
                className="mr-2 inline-block size-2.5 rounded-full bg-signal align-[0.15em] ring-1 ring-ink/40"
              />
              <span className="sr-only">{`${unreadLabel} `}</span>
            </>
          )}
          {href ? (
            <ItemLink
              href={href}
              onOpen={read ? undefined : onOpen}
              className="text-inherit no-underline decoration-link decoration-2 hover:underline"
            >
              {title}
            </ItemLink>
          ) : (
            title
          )}
        </h2>
        <p className="mt-0 mb-2 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-sm text-muted">
          {format ? <FormatBadge format={format.kind} label={format.label} /> : null}
          <span className="font-bold text-ink">{sourceName}</span>
          <span>{dateLabel}</span>
          {alsoSeenIn ? <span data-also-seen-in>{alsoSeenIn}</span> : null}
        </p>
        {excerpt ? (
          <p data-excerpt className="mt-0 mb-2.5 line-clamp-3 max-w-measure text-[0.9375rem] leading-normal wrap-anywhere">
            {excerpt}
          </p>
        ) : null}
        {axes.length > 0 ? (
          <ul data-axes className="m-0 flex list-none flex-wrap gap-1.5 p-0 text-[0.8125rem]">
            {axes.map((axis) => (
              <li key={axis} className="rounded bg-chip px-2 py-px">
                {axis}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {children ? <div className={`self-start max-sm:mt-3.5 ${leading ? "ml-3 max-sm:col-start-2 max-sm:ml-0" : ""}`}>{children}</div> : null}
    </li>
  );
}
