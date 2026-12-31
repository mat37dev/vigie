"use client";

import { useState } from "react";
import { buttonPrimary } from "./ui";

type Props = {
  /** The id of the element that holds the preview. */
  previewId: string;
  /** What an editor without formatting receives. */
  markdown: string;
  texts: { copy: string; copied: string; failed: string };
};

/**
 * Copies the preview with its formatting, so Word and Google Docs paste headings, tables and links. The HTML is taken
 * from the page without its computed styles: the colours of the dark theme do not follow. When the browser refuses the
 * copy, the preview is selected instead, ready for the keyboard.
 */
export function CopyReport({ previewId, markdown, texts }: Props) {
  const [message, setMessage] = useState("");

  async function copy() {
    const preview = document.getElementById(previewId);
    if (!preview) return;
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([preview.innerHTML], { type: "text/html" }),
          "text/plain": new Blob([markdown], { type: "text/plain" }),
        }),
      ]);
      setMessage(texts.copied);
    } catch {
      window.getSelection()?.selectAllChildren(preview);
      setMessage(texts.failed);
    }
  }

  return (
    <>
      <button type="button" onClick={copy} className={buttonPrimary}>
        {texts.copy}
      </button>
      <span role="status" className="order-last basis-full text-[0.9375rem] font-bold empty:hidden">
        {message}
      </span>
    </>
  );
}
