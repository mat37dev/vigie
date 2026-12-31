"use client";

import { useEffect, useState } from "react";

/** How long the end of a save stays on screen, in milliseconds. */
const SHOWN_MS = 5_000;

/**
 * The state of a save asked with the keyboard, at the bottom of the window: the member is in the middle of the text,
 * where neither the notice at the top of the form nor its buttons show, and keeps the focus there. The live region
 * is always there, so that each change of its text is announced.
 */
export function SaveStatus({ text }: { text: string | null }) {
  const [over, setOver] = useState(false);
  useEffect(() => {
    if (text === null) {
      return;
    }
    const timer = window.setTimeout(() => setOver(true), SHOWN_MS);
    return () => {
      window.clearTimeout(timer);
      setOver(false);
    };
  }, [text]);
  const shown = text !== null && !over;

  return (
    <p
      role="status"
      data-save-status
      className={
        shown
          ? "fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] left-1/2 z-10 m-0 w-max max-w-[calc(100%-2rem)] -translate-x-1/2 rounded-lg bg-ink px-4 py-2.5 font-bold text-paper"
          : "sr-only"
      }
    >
      {shown ? text : null}
    </p>
  );
}
