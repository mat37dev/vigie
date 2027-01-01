import type { RisingTerm, RisingWeek } from "@/stats/rising";
import { WeekBars } from "./week-bars";

export type RisingListProps = {
  terms: RisingTerm[];
  /** Such as "12 this week, 3 the week before". */
  countLabel: (term: RisingTerm) => string;
  /** The weeks of a term in one sentence, for screen readers. */
  weeksLabel: (term: RisingTerm) => string;
  /** The tooltip of a week, such as "Dec 9 to Dec 15: 12 titles". */
  weekText: (week: RisingWeek) => string;
  /** What a bar counts, written once under the list. */
  note: string;
  /** What a dash stands for, added to the note when there is one. */
  missingNote: string;
  emptyText: string;
};

/** The words of the pack that take more room in this week's titles than last week, each with its last weeks. */
export function RisingList({ terms, countLabel, weeksLabel, weekText, note, missingNote, emptyText }: RisingListProps) {
  if (terms.length === 0) {
    return <p className="m-0 text-[0.9375rem] text-muted">{emptyText}</p>;
  }
  const missing = terms.some((term) => term.weeks.some((week) => week.count === null));
  return (
    <>
      <ul data-rising className="m-0 list-none border-b border-line p-0">
        {terms.map((term) => (
          <li key={term.term} className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1 border-t border-line py-2 text-sm">
            <span className="min-w-0 flex-1 basis-32">
              <span className="block font-bold wrap-anywhere">{term.term}</span>
              <span className="block text-muted">{countLabel(term)}</span>
            </span>
            <WeekBars weeks={term.weeks} label={weeksLabel(term)} weekText={weekText} />
          </li>
        ))}
      </ul>
      <p className="mt-1 mb-0 text-xs text-muted">{missing ? `${note} ${missingNote}` : note}</p>
    </>
  );
}
