import type { RisingTerm } from "@/stats/rising";

export type RisingListProps = {
  terms: RisingTerm[];
  /** Such as "12 this week, 3 the week before". */
  countLabel: (term: RisingTerm) => string;
  emptyText: string;
};

/** The words of the pack that take more room in this week's titles than last week. */
export function RisingList({ terms, countLabel, emptyText }: RisingListProps) {
  if (terms.length === 0) {
    return <p className="m-0 text-[0.9375rem] text-muted">{emptyText}</p>;
  }
  return (
    <ul data-rising className="m-0 flex list-none flex-wrap gap-2 p-0">
      {terms.map((term) => (
        <li key={term.term} className="rounded-full border border-line-strong px-3 py-1 text-sm">
          <span className="font-bold">{term.term}</span> <span className="text-muted">{countLabel(term)}</span>
        </li>
      ))}
    </ul>
  );
}
