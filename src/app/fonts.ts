import { Atkinson_Hyperlegible_Next, Big_Shoulders, Big_Shoulders_Stencil } from "next/font/google";

// Self-hosted at build time by next/font: no request to a font service from the visitor's browser.
// next/font has no fallback metrics for these families, so the size-adjusted fallback is turned off and the
// font stacks of the theme in globals.css apply while the fonts load.

/** Body text: designed for legibility, including for readers with low vision. */
export const bodyFont = Atkinson_Hyperlegible_Next({
  subsets: ["latin", "latin-ext"],
  variable: "--font-atkinson",
  display: "swap",
  adjustFontFallback: false,
});

/** Page titles: a condensed face in the spirit of painted signage. */
export const displayFont = Big_Shoulders({
  subsets: ["latin", "latin-ext"],
  variable: "--font-big-shoulders",
  display: "swap",
  adjustFontFallback: false,
});

/** The wordmark only. */
export const stencilFont = Big_Shoulders_Stencil({
  subsets: ["latin"],
  variable: "--font-big-shoulders-stencil",
  display: "swap",
  adjustFontFallback: false,
});
