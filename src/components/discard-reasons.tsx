import { giveReason } from "@/app/[locale]/app/inbox/actions";
import { DISCARD_REASONS, type DiscardReason } from "@/inbox/reasons";

/** The words of the reasons, and of their group. */
export type ReasonLabels = { group: string } & Record<DiscardReason, string>;

type Props = {
  locale: string;
  /** The discard the reason is about: see `LastDiscard`. */
  discardId: number;
  chosen: DiscardReason | null;
  labels: ReasonLabels;
};

/**
 * Why the last discard was made, as one button per reason in the undo bar. It is optional: the discard is already
 * done. The chosen one is pressed, with a tick, and pressing it again takes it back. Each shows the key that presses it.
 */
export function DiscardReasons({ locale, discardId, chosen, labels }: Props) {
  return (
    <form action={giveReason} data-discard-reasons className="m-0">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="id" value={discardId} />
      <div role="group" aria-label={labels.group} className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <span aria-hidden="true" className="text-sm">
          {labels.group}
        </span>
        {DISCARD_REASONS.map((reason, index) => {
          const pressed = reason === chosen;
          return (
            <button
              key={reason}
              type="submit"
              name="reason"
              value={pressed ? "" : reason}
              data-reason={reason}
              aria-pressed={pressed}
              aria-keyshortcuts={String(index + 1)}
              className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-lg border-[1.5px] border-paper bg-transparent px-2.5 text-sm text-paper hover:underline aria-pressed:bg-paper aria-pressed:font-bold aria-pressed:text-ink"
            >
              <span aria-hidden="true" className={pressed ? undefined : "opacity-80 max-sm:hidden"}>
                {pressed ? "✓" : index + 1}
              </span>
              {labels[reason]}
            </button>
          );
        })}
      </div>
    </form>
  );
}
