/**
 * Tailwind class lists shared by several pages. They are complete class names in plain strings, so Tailwind
 * finds them when it scans the sources.
 */

/** The width and side padding of the page content, aligned with the header and the footer. */
export const pageFrame = "mx-auto w-full max-w-page px-6 max-sm:px-4";

/** Title of an app page. */
export const pageTitle = "m-0 text-[2.75rem] max-sm:text-[2.25rem]";

const buttonShape =
  "inline-flex min-h-11 cursor-pointer items-center justify-center rounded-lg border-[1.5px] px-[1.125rem] py-1 font-bold leading-[1.2] no-underline motion-safe:transition-colors motion-safe:duration-100";

/** Outlined button, also used for links that act as buttons. */
export const button = `${buttonShape} border-ink bg-transparent text-ink hover:bg-hover`;

/** The main action of a screen, in signal yellow. */
export const buttonPrimary = `${buttonShape} border-signal bg-signal text-on-signal hover:border-signal-hover hover:bg-signal-hover`;

/** A text field or a text area, with a red border when it is marked invalid. */
export const textInput =
  "min-h-[2.875rem] rounded-lg border-[1.5px] border-line-strong bg-surface px-3 py-2 text-[1.0625rem] font-normal text-inherit focus-visible:border-focus focus-visible:outline-offset-0 aria-[invalid=true]:border-error";
