export const LOCALES = ["fr", "en"] as const;
export const DEFAULT_LOCALE = "fr";

export type Locale = (typeof LOCALES)[number];

/** The time zone dates are shown in: the team works from France. */
export const DISPLAY_TIME_ZONE = "Europe/Paris";
