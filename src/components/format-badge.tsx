import type { ReactNode } from "react";
import type { ItemFormat } from "@/collect/format";

/** The colour of each format; an article, the most common, stays grey so the others stand out. */
const TONE: Record<ItemFormat, string> = {
  article: "text-muted",
  video: "text-fmt-video",
  podcast: "text-fmt-podcast",
  release: "text-fmt-release",
  filing: "text-fmt-filing",
  market: "text-fmt-market",
};

/** One small line icon per format, drawn on a 16-unit grid with the text colour. */
const ICON: Record<ItemFormat, ReactNode> = {
  article: (
    <>
      <path d="M4 1.75h5.5L12.5 4.75v9.5h-8.5z" />
      <path d="M6.5 7.5h3.5M6.5 10h3.5" />
    </>
  ),
  video: (
    <>
      <rect x="1.75" y="3.25" width="12.5" height="9.5" rx="1.5" />
      <path d="M6.75 5.75v4.5l3.75-2.25z" fill="currentColor" />
    </>
  ),
  podcast: (
    <>
      <rect x="5.75" y="1.75" width="4.5" height="7.5" rx="2.25" />
      <path d="M3.5 7.5a4.5 4.5 0 0 0 9 0M8 12v2.25" />
    </>
  ),
  release: (
    <>
      <path d="M1.75 2.75v4.5l7 7 5.5-5.5-7-7h-4.5z" />
      <circle cx="5" cy="5" r="1" fill="currentColor" />
    </>
  ),
  filing: (
    <>
      <path d="M1.75 5.5 8 2l6.25 3.5M3.25 6.5v5.5M6.25 6.5v5.5M9.75 6.5v5.5M12.75 6.5v5.5M1.75 14h12.5" />
    </>
  ),
  market: (
    <>
      <path d="m1.75 11.5 4-4 3 3 5.5-5.5" />
      <path d="M10.25 5h4v4" />
    </>
  ),
};

/**
 * The format of an item, as an icon and a word such as "Video", coloured per format. The word is the
 * information: the icon and the colour only help to scan a list.
 */
export function FormatBadge({ format, label }: { format: ItemFormat; label: string }) {
  return (
    <span
      data-format={format}
      className={`inline-flex shrink-0 items-center gap-1 rounded border border-current/35 px-1.5 text-[0.8125rem] leading-5 font-bold ${TONE[format]}`}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        className="size-3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {ICON[format]}
      </svg>
      {label}
    </span>
  );
}
