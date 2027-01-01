/** What a visitor shares of a public page: its title and its address, never a text of the page. */
export type SharedLink = { title: string; url: string };

/** The parts of the browser's `navigator` that sharing uses. Both are missing on a site served without HTTPS. */
export type SharingBrowser = {
  share?: (data: ShareData) => Promise<void>;
  clipboard?: { writeText: (text: string) => Promise<void> };
};

export type ShareOutcome = "shared" | "cancelled" | "copied" | "refused";

/** The visitor closed the share sheet, or asked for it again while it was open. */
const CANCELLED = new Set(["AbortError", "InvalidStateError"]);

/**
 * Opens the share sheet of the browser, or copies the address where there is none or it cannot open. A visitor who
 * closes the sheet changed their mind: nothing is copied behind their back.
 */
export async function shareLink({ title, url }: SharedLink, browser: SharingBrowser): Promise<ShareOutcome> {
  if (browser.share) {
    try {
      await browser.share({ title, url });
      return "shared";
    } catch (error) {
      if (error instanceof Error && CANCELLED.has(error.name)) {
        return "cancelled";
      }
    }
  }
  if (!browser.clipboard) {
    return "refused";
  }
  try {
    await browser.clipboard.writeText(url);
    return "copied";
  } catch {
    return "refused";
  }
}
