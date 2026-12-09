export type PublicSourceEntry = {
  id: string;
  name: string;
  /** Short facts shown under the name, such as "English" and "Push", or the removal date. */
  details: string[];
  /** The retention rate between 0 and 1; null when nothing has been sorted yet. */
  rate: number | null;
  /** The rate in words, such as "25 %", or "—" when there is none. */
  rateLabel: string;
  /** What the rate is made of, such as "3 kept out of 12 sorted". */
  countsLabel: string;
};

/**
 * Sources of a pack on its public method page: what each one is and the share of its items that was kept.
 * It takes plain strings only, so it needs no translation context and shows nothing it is not given.
 */
export function PublicSourceList({ sources }: { sources: PublicSourceEntry[] }) {
  return (
    <ul className="m-0 list-none border-t border-line p-0">
      {sources.map((source) => (
        <li
          key={source.id}
          data-source={source.id}
          className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-5 border-b border-line py-3"
        >
          <div className="min-w-0">
            <p className="m-0 font-bold wrap-anywhere">{source.name}</p>
            {source.details.length > 0 ? (
              <p className="m-0 flex flex-wrap gap-x-3 text-sm text-muted">
                {source.details.map((detail) => (
                  <span key={detail}>{detail}</span>
                ))}
              </p>
            ) : null}
          </div>
          <div className="flex flex-col items-end text-right">
            <p data-rate className="m-0 flex items-center gap-2.5 font-bold tabular-nums">
              {source.rate === null ? null : (
                // The rate drawn as a gauge: the full track is every sorted item, the filled part the kept ones.
                <span aria-hidden="true" className="relative h-1.5 w-16 overflow-hidden rounded-full bg-line max-sm:w-10">
                  <span className="absolute inset-y-0 left-0 bg-ink" style={{ width: `${Math.round(source.rate * 100)}%` }} />
                </span>
              )}
              {source.rateLabel}
            </p>
            <p data-counts className="m-0 text-sm text-muted tabular-nums">
              {source.countsLabel}
            </p>
          </div>
        </li>
      ))}
    </ul>
  );
}
