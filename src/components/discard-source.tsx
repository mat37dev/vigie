"use client";

import { useTranslations } from "next-intl";
import { useActionState, useEffect, useId, useRef } from "react";
import { discardMany, previewSource } from "@/app/[locale]/app/inbox/actions";
import { trapFocus } from "./inbox-shortcuts";
import { button, buttonPrimary, textButton } from "./ui";

type Props = {
  locale: string;
  packId: string;
  sourceId: string;
  sourceName: string;
  /** The item the button belongs to, near which the focus stays afterwards. */
  itemId: number;
};

/**
 * "Discard all from this source": asks the server which items that is now, says how many, and discards those very
 * items once the member confirms. An item collected in between was not counted, so it is not discarded.
 */
export function DiscardSource({ locale, packId, sourceId, sourceName, itemId }: Props) {
  const t = useTranslations("Inbox");
  const [preview, ask, asking] = useActionState(previewSource, null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const opened = useRef<typeof preview>(null);
  const titleId = useId();
  const textId = useId();

  useEffect(() => {
    // Once per answer: the effect also runs when the page is shown again after a visit elsewhere.
    if (preview !== null && preview !== opened.current) {
      opened.current = preview;
      dialogRef.current?.showModal();
    }
  }, [preview]);

  const count = preview?.itemIds.length ?? 0;

  return (
    <>
      <form action={ask} className="m-0">
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="pack" value={packId} />
        <input type="hidden" name="source" value={sourceId} />
        <button
          type="submit"
          aria-haspopup="dialog"
          aria-disabled={asking}
          className={textButton}
          aria-label={t("discardSourceItem", { source: sourceName })}
        >
          {t("discardSource")}
        </button>
      </form>
      {preview !== null ? (
        <dialog
          ref={dialogRef}
          aria-labelledby={titleId}
          aria-describedby={textId}
          onKeyDown={trapFocus}
          className="m-auto w-[min(32rem,calc(100%-2rem))] rounded-lg border-[1.5px] border-line-strong bg-paper p-6 text-ink backdrop:bg-ink/50"
        >
          <h2 id={titleId} className="mt-0 mb-2 text-[1.75rem] wrap-anywhere">
            {t("discardSourceTitle", { count, source: sourceName })}
          </h2>
          <p id={textId} className="mt-0 mb-5 text-[0.9375rem]">
            {t(count > 0 ? "discardSourceText" : "discardSourceNone")}
          </p>
          <form
            action={discardMany}
            data-batch-discard={itemId}
            onSubmit={() => dialogRef.current?.close()}
            className="m-0 flex flex-wrap justify-end gap-3"
          >
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="pack" value={packId} />
            <input type="hidden" name="source" value={sourceId} />
            <input type="hidden" name="items" value={preview.itemIds.join(",")} />
            {/* First, so it takes the focus: Enter pressed too soon discards nothing. */}
            <button type="button" className={button} onClick={() => dialogRef.current?.close()}>
              {t(count > 0 ? "discardSourceCancel" : "closeUndo")}
            </button>
            {count > 0 ? (
              <button type="submit" className={buttonPrimary}>
                {t("discardSourceConfirm", { count })}
              </button>
            ) : null}
          </form>
        </dialog>
      ) : null}
    </>
  );
}
