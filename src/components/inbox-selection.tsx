"use client";

import { useTranslations } from "next-intl";
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { discardMany } from "@/app/[locale]/app/inbox/actions";
import { button, textButton } from "./ui";

type Selection = { selected: ReadonlySet<number>; toggle: (itemId: number) => void };

const SelectionContext = createContext<Selection | null>(null);

type Props = {
  locale: string;
  packId: string;
  /** The items of the page, in order: only they can be selected. */
  itemIds: number[];
  /** The list, whose rows each hold a `SelectItem`. */
  children: ReactNode;
};

/**
 * The selection of the inbox, above the list it applies to: a box that selects the whole page, the number selected
 * and the button that discards them. A selection never reaches past the page shown: give the component a `key` made
 * from the view, so that another page or filter starts from nothing. An item that leaves the page leaves the
 * selection too, and comes back unselected after an undo.
 */
export function InboxSelection({ locale, packId, itemIds, children }: Props) {
  const t = useTranslations("Inbox");
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [shown, setShown] = useState(itemIds);
  const allRef = useRef<HTMLInputElement>(null);

  // The page was drawn again: forget the selected items that left it.
  if (shown !== itemIds) {
    setShown(itemIds);
    setSelected(new Set(itemIds.filter((id) => selected.has(id))));
  }

  const count = selected.size;
  const all = count > 0 && count === itemIds.length;

  useEffect(() => {
    if (allRef.current) {
      allRef.current.indeterminate = count > 0 && !all;
    }
  }, [count, all]);

  function toggle(itemId: number) {
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(itemId)) {
        next.add(itemId);
      }
      return next;
    });
  }

  function clear() {
    setSelected(new Set());
    // The button is about to go: the focus moves to the box beside it rather than to the top of the page.
    allRef.current?.focus();
  }

  return (
    <SelectionContext value={{ selected, toggle }}>
      <div
        data-selection-bar
        className="sticky top-0 z-10 flex min-h-14 flex-wrap items-center gap-x-5 border-b border-line bg-paper py-1.5"
      >
        <label className="inline-flex min-h-11 cursor-pointer items-center gap-3 text-[0.9375rem]">
          <input
            ref={allRef}
            type="checkbox"
            checked={all}
            onChange={() => setSelected(all ? new Set() : new Set(itemIds))}
            className="size-5 accent-ink"
          />
          {/* On a phone the number takes its place, so the bar stays short; screen readers keep the name. */}
          <span className={count > 0 ? "max-sm:sr-only" : undefined}>{t("selectPage")}</span>
        </label>
        {/* Always in the page, so that screen readers announce each change of the number. */}
        <p role="status" className={count === 0 ? "sr-only" : "m-0 text-[0.9375rem] font-bold tabular-nums"}>
          {t("selectedCount", { count })}
        </p>
        {count > 0 ? (
          <div className="flex items-center gap-x-5 sm:ml-auto">
            <button type="button" className={textButton} onClick={clear}>
              {t("clearSelection")}
            </button>
            <form action={discardMany} data-batch-discard className="m-0">
              <input type="hidden" name="locale" value={locale} />
              <input type="hidden" name="pack" value={packId} />
              <input type="hidden" name="items" value={itemIds.filter((id) => selected.has(id)).join(",")} />
              <button type="submit" data-shortcut="discard-selected" className={button}>
                {t("discardSelected")}
              </button>
            </form>
          </div>
        ) : null}
      </div>
      {children}
    </SelectionContext>
  );
}

/** The box that selects one item of the list. */
export function SelectItem({ itemId, label }: { itemId: number; label: string }) {
  const selection = useContext(SelectionContext);
  if (selection === null) {
    return null;
  }
  return (
    // The label widens the target around the box; the name comes from the input, which carries the title.
    <label className="-mt-2.5 -ml-3 inline-flex size-11 cursor-pointer items-center justify-center">
      <input
        type="checkbox"
        data-shortcut="select"
        aria-label={label}
        checked={selection.selected.has(itemId)}
        onChange={() => selection.toggle(itemId)}
        className="size-5 accent-ink"
      />
    </label>
  );
}
