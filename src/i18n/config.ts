export const LOCALES = ["fr", "en"] as const;
export const DEFAULT_LOCALE = "fr";

export type Locale = (typeof LOCALES)[number];
