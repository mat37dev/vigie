import Link from "next/link";
import { button, buttonPrimary } from "./ui";

export type TodayTaskProps = {
  kind: string;
  /** Its place in the list; a done task shows a tick instead. */
  number: number;
  title: string;
  text: string;
  /** A warning on a line of its own under the text. */
  notice?: string;
  /** Shown beside a done task for screen readers, such as "Done". */
  doneLabel: string;
  done: boolean;
  /** The first task of the day stands out. */
  primary?: boolean;
  /** Where the task is done; a done task has no button. */
  action?: { href: string; label: string };
};

/** One task of the "Today" page: its number, what to do and why, and the button that leads to it. Done, it is ticked and greyed. */
export function TodayTask({ kind, number, title, text, notice, doneLabel, done, primary, action }: TodayTaskProps) {
  return (
    <li
      data-task={kind}
      data-done={done ? "true" : undefined}
      className={`grid grid-cols-[2.25rem_minmax(0,1fr)_auto] items-start gap-4 rounded-lg border px-4 py-3.5 max-sm:grid-cols-[2.25rem_minmax(0,1fr)] ${
        done ? "border-line text-muted" : primary ? "border-ink bg-surface" : "border-line-strong"
      }`}
    >
      <span
        aria-hidden="true"
        className={`inline-flex size-9 items-center justify-center rounded-full border-2 font-bold tabular-nums ${
          done ? "border-line text-muted" : "border-ink bg-signal text-on-signal"
        }`}
      >
        {done ? "✓" : number}
      </span>
      <div className="min-w-0">
        <h3 className={`mt-0 mb-1 font-sans text-[1.125rem] leading-[1.3] font-bold tracking-normal ${done ? "text-muted" : ""}`}>
          {title}
          {done ? <span className="sr-only"> ({doneLabel})</span> : null}
        </h3>
        <p className="m-0 text-[0.9375rem] leading-[1.45]">{text}</p>
        {notice ? (
          <p data-notice className="mt-1 mb-0 text-[0.9375rem] leading-[1.45] font-bold">
            {notice}
          </p>
        ) : null}
      </div>
      {action && !done ? (
        <Link href={action.href} className={`${primary ? buttonPrimary : button} max-sm:col-start-2 max-sm:justify-self-start`}>
          {action.label}
        </Link>
      ) : null}
    </li>
  );
}
