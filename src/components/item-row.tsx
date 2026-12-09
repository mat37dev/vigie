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
  /** Controls shown under the item, such as the discard button. */
  children?: ReactNode;
};

/**
 * One item of the inbox. It takes plain strings only, so it needs no translation context. Every value is
 * rendered as text, and only an http(s) address becomes a link.
 */
export function ItemRow({ title, url, sourceName, dateLabel, excerpt, axes, children }: ItemRowProps) {
  const href = safeHttpUrl(url);

  return (
    <li className="item">
      <h2 className="item-title">
        {href ? (
          <a href={href} target="_blank" rel="noopener noreferrer">
            {title}
          </a>
        ) : (
          title
        )}
      </h2>
      <p className="item-meta">
        <span className="item-source">{sourceName}</span>
        <span>{dateLabel}</span>
      </p>
      {excerpt ? <p className="item-excerpt">{excerpt}</p> : null}
      {axes.length > 0 ? (
        <ul className="item-axes">
          {axes.map((axis) => (
            <li key={axis}>{axis}</li>
          ))}
        </ul>
      ) : null}
      {children}
    </li>
  );
}
