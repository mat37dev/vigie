export type ReadjustmentEntry = {
  /** `YYYY-MM-DD`, for the machine-readable date. */
  day: string;
  /** The day for the locale, such as "Dec 15, 2026". */
  dateLabel: string;
  /** The pull requests of that day and what they changed. */
  notes: Array<{ pr: number; summary: string; href: string; linkText: string }>;
  /** The sources added, then the ones removed, each under its count; a kind with none is left out. */
  changes: Array<{
    kind: "added" | "removed";
    label: string;
    /** `detail` is what a removed source gave before it left. */
    sources: Array<{ id: string; name: string; detail?: string }>;
  }>;
};

/**
 * The readjustments of a pack on its public method page: the day on the left, what changed and why on the right.
 * It takes plain strings only, so it needs no translation context and shows nothing it is not given.
 */
export function ReadjustmentList({ entries }: { entries: ReadjustmentEntry[] }) {
  return (
    <ol className="m-0 list-none border-t border-line p-0">
      {entries.map((entry) => (
        <li
          key={entry.day}
          data-readjustment={entry.day}
          className="grid grid-cols-[8rem_minmax(0,1fr)] gap-x-5 gap-y-2 border-b border-line py-4 max-sm:grid-cols-1"
        >
          <h3 className="m-0 font-sans text-base font-bold tracking-normal tabular-nums">
            <time dateTime={entry.day}>{entry.dateLabel}</time>
          </h3>
          <div className="flex min-w-0 flex-col gap-3">
            {entry.notes.map((note) => (
              <p key={note.pr} className="m-0 wrap-anywhere">
                {note.summary}{" "}
                <a href={note.href} className="text-sm whitespace-nowrap">
                  {note.linkText}
                </a>
              </p>
            ))}
            {entry.changes.map((change) => (
              <div key={change.kind} data-change={change.kind}>
                <p className="m-0 text-sm text-muted">{change.label}</p>
                <ul className="m-0 list-none p-0">
                  {change.sources.map((source) => (
                    <li key={source.id} data-source={source.id} className="py-0.5">
                      <span className="font-bold wrap-anywhere">{source.name}</span>
                      {source.detail ? (
                        <span className="block text-sm text-muted tabular-nums">{source.detail}</span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </li>
      ))}
    </ol>
  );
}
