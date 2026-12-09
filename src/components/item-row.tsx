import type { ReactNode } from "react";
import { safeHttpUrl } from "@/inbox/params";

export type ItemRowProps = {
  title: string;
  url: string;
  sourceName: string;
  dateLabel: string;
  excerpt: string;
  /** Display names of the axes the item matched. */
  axes: string[];
  /** Controls shown beside the item (under it on phones), such as the discard button. */
  children?: ReactNode;
};

/**
 * One item of the inbox. It takes plain strings only, so it needs no translation context. Every value is
 * rendered as text, and only an http(s) address becomes a link.
 *
 * Items form a list to scan, not cards: the content runs down the left column and the controls sit on the
 * right, so the eye moves from title to title.
 */
export function ItemRow({ title, url, sourceName, dateLabel, excerpt, axes, children }: ItemRowProps) {
  const href = safeHttpUrl(url);

  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 border-b border-line py-5 max-sm:grid-cols-1">
      <div className="min-w-0">
        <h2 className="mt-0 mb-1 max-w-measure font-sans text-[1.1875rem] leading-[1.3] tracking-normal wrap-anywhere">
          {href ? (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-ink no-underline decoration-link decoration-2 visited:text-muted hover:underline"
            >
              {title}
            </a>
          ) : (
            title
          )}
        </h2>
        <p className="mt-0 mb-2 flex flex-wrap gap-x-3.5 text-sm text-muted">
          <span className="font-bold text-ink">{sourceName}</span>
          <span>{dateLabel}</span>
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
      {children ? <div className="self-start max-sm:mt-3.5">{children}</div> : null}
    </li>
  );
}
