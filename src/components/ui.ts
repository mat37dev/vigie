/**
 * Tailwind class lists shared by several pages. They are complete class names in plain strings, so Tailwind
 * finds them when it scans the sources.
 */

/** The width and side padding of the page content, aligned with the header and the footer. */
export const pageFrame = "mx-auto w-full max-w-page px-6 max-sm:px-4";

/** A link of the header; the current page is marked in yellow under it. */
export const navLink =
  "relative inline-flex min-h-16 items-center text-ink no-underline hover:underline max-sm:min-h-12 aria-[current=page]:font-bold aria-[current=page]:after:absolute aria-[current=page]:after:inset-x-0 aria-[current=page]:after:-bottom-px aria-[current=page]:after:h-1 aria-[current=page]:after:bg-signal";

/** Title of an app page. */
export const pageTitle = "m-0 text-[2.75rem] max-sm:text-[2.25rem]";

/** A small heading over a part of a page, such as "Summary" or "Axes": in the title face, muted, never in capitals. */
export const sectionLabel = "mt-0 mb-2 text-xl text-muted";

const buttonShape =
  "inline-flex min-h-11 cursor-pointer items-center justify-center rounded-lg border-[1.5px] px-[1.125rem] py-1 font-bold leading-[1.2] no-underline motion-safe:transition-colors motion-safe:duration-100";

/** Outlined button, also used for links that act as buttons. */
export const button = `${buttonShape} border-ink bg-transparent text-ink hover:bg-hover`;

/** The main action of a screen, in signal yellow. */
export const buttonPrimary = `${buttonShape} border-signal bg-signal text-on-signal hover:border-signal-hover hover:bg-signal-hover`;

/** A text field or a text area, with a red border when it is marked invalid. */
export const textInput =
  "min-h-[2.875rem] rounded-lg border-[1.5px] border-line-strong bg-surface px-3 py-2 text-[1.0625rem] font-normal text-inherit focus-visible:border-focus focus-visible:outline-offset-0 aria-[invalid=true]:border-error";

/** A pack tab above a list; the current one is marked in yellow like the header. */
export const tab =
  "relative inline-flex min-h-11 items-center text-lg text-muted no-underline hover:text-ink aria-[current=page]:font-bold aria-[current=page]:text-ink aria-[current=page]:after:absolute aria-[current=page]:after:inset-x-0 aria-[current=page]:after:-bottom-px aria-[current=page]:after:h-1 aria-[current=page]:after:bg-signal";

/** Choices side by side, such as "All sources" and "My sources". */
export const toggleGroup = "inline-flex overflow-hidden rounded-lg border-[1.5px] border-line-strong";

/** One choice of a toggle group; the chosen one is inverted. Every choice after the first adds `toggleDivider`. */
export const toggleLink =
  "inline-flex min-h-10 items-center px-3.5 text-[0.9375rem] text-ink no-underline hover:bg-hover aria-[current=true]:bg-ink aria-[current=true]:font-bold aria-[current=true]:text-paper focus-visible:-outline-offset-3";

/** The line between two choices of a toggle group. */
export const toggleDivider = "border-l-[1.5px] border-line-strong";

/** A quiet action that reads as a link, for what matters less than the buttons beside it. */
export const textButton =
  "inline-flex min-h-10 cursor-pointer items-center border-0 bg-transparent p-0 text-sm text-muted underline underline-offset-[0.15em] hover:text-ink";
