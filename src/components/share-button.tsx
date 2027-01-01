"use client";

import { useEffect, useState } from "react";
import { type SharedLink, shareLink, type ShareOutcome } from "@/public/share";
import { textButton, textInput } from "./ui";
import { useReady } from "./use-ready";

type Props = SharedLink & {
  texts: {
    share: string;
    copied: string;
    /** The label of the field that holds the link when the browser refuses the copy. */
    refused: string;
  };
};

/**
 * Shares a public page, for a row that wraps (`flex flex-wrap`): what the click gives shows beside the button or under
 * it. When the copy is refused the link is shown, selected, ready for the keyboard. The button does nothing without its
 * script, so it keeps its room but stays hidden until then.
 */
export function ShareButton({ title, url, texts }: Props) {
  const ready = useReady();
  const [outcome, setOutcome] = useState<ShareOutcome | null>(null);

  // Next.js keeps the page a visitor leaves, with its state: coming back, they find the button as it was at first.
  useEffect(() => () => setOutcome(null), []);

  async function share() {
    // Emptied first, so that a second copy is announced too.
    setOutcome(null);
    setOutcome(await shareLink({ title, url }, navigator));
  }

  return (
    <>
      <button type="button" onClick={share} className={`${textButton} ${ready ? "" : "invisible"}`}>
        {texts.share}
      </button>
      <span role="status" className="text-sm font-bold text-ink">
        {outcome === "copied" ? texts.copied : null}
      </span>
      {outcome === "refused" ? (
        <label className="flex basis-full flex-col gap-1.5 text-sm font-bold text-ink">
          {texts.refused}
          <input readOnly autoFocus value={url} onFocus={(event) => event.currentTarget.select()} className={textInput} />
        </label>
      ) : null}
    </>
  );
}
