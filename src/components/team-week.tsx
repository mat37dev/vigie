import type { MemberWeek } from "@/today/team";

const FIGURES = ["sorted", "sheets", "reviews", "articles"] as const;

export type TeamWeekProps = {
  /** What the table is, for a screen reader. */
  caption: string;
  /** The name of each row, and of the column that holds them. */
  labels: Record<(typeof FIGURES)[number] | "member", string>;
  /** In the order to show them: by name, so the figures are not read as a ranking. */
  members: MemberWeek[];
};

/**
 * What each member did in a week: a column per member, a row per figure. The names wrap; a team too large for the
 * width scrolls sideways.
 */
export function TeamWeek({ caption, labels, members }: TeamWeekProps) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-[0.9375rem]">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-line align-bottom">
            <th scope="col" className="py-1.5 pr-1 text-left font-normal">
              <span className="sr-only">{labels.member}</span>
            </th>
            {members.map((member) => (
              <th key={member.id} scope="col" className="py-1.5 pl-2 text-right text-sm leading-tight font-bold">
                {member.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {FIGURES.map((figure) => (
            <tr key={figure} className="border-b border-line last:border-b-0">
              <th scope="row" className="py-1.5 pr-1 text-left leading-snug font-normal text-muted">
                {labels[figure]}
              </th>
              {members.map((member) => (
                <td key={member.id} className="py-1.5 pl-2 text-right align-bottom tabular-nums">
                  {member[figure]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
