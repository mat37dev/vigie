import Link from "next/link";

export type KeyDateEntry = {
  id: string;
  /** First day, `YYYY-MM-DD`, for the machine-readable date. */
  start: string;
  /** The day or the days for the locale, such as "10 déc. 2026" or "2–4 juin 2027". */
  dateLabel: string;
  label: string;
  /** "Today" or "Ongoing" when the date is under way. */
  status?: string;
  /** The axis, linking to the pack page filtered by it; `label` is its accessible name, such as "Axis: Platform". */
  axis?: { name: string; href: string; label: string };
  /** More about the date, outside the site; `label` says which date it is about. */
  link?: { href: string; text: string; label: string };
};

/**
 * The key dates of a pack, one per row: the day on the left, what happens on the right. It takes plain strings
 * only, so it needs no translation context.
 */
export function KeyDateList({ entries }: { entries: KeyDateEntry[] }) {
  return (
    <ul className="m-0 list-none border-t border-line p-0">
      {entries.map((entry) => (
        <li
          key={entry.id}
          data-key-date={entry.id}
          className="grid grid-cols-[11rem_minmax(0,1fr)] gap-x-5 gap-y-1 border-b border-line py-3 max-sm:grid-cols-1"
        >
          <p className="m-0 font-bold tabular-nums">
            {/* HTML has no machine-readable form for a range of days: the first day is given, the text says the rest. */}
            <time dateTime={entry.start}>{entry.dateLabel}</time>
          </p>
          <div className="min-w-0">
            <p className="m-0 flex flex-wrap items-baseline gap-x-2.5 wrap-anywhere">
              <span>{entry.label}</span>
              {entry.status ? (
                <span data-status className="rounded bg-chip px-2 text-[0.8125rem] font-bold text-ink">
                  {entry.status}
                </span>
              ) : null}
            </p>
            {entry.axis || entry.link ? (
              <p className="mt-1 mb-0 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                {entry.axis ? (
                  <Link
                    data-axis
                    href={entry.axis.href}
                    aria-label={entry.axis.label}
                    className="rounded bg-chip px-2 py-px text-ink no-underline hover:underline"
                  >
                    {entry.axis.name}
                  </Link>
                ) : null}
                {entry.link ? (
                  <a data-link href={entry.link.href} aria-label={entry.link.label} className="inline-flex min-h-6 items-center">
                    {entry.link.text}
                  </a>
                ) : null}
              </p>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}
