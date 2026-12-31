import { publicDigestsPath } from "@/digests/paths";
import {
  type PackTab,
  publicCalendarPath,
  publicDecisionPath,
  publicMethodPath,
  publicPackPath,
  publicSelectionPath,
  publicTrendsPath,
} from "./params";

/** Path of a tab of a pack's public pages, for a locale. */
export function packTabPath(tab: PackTab, locale: string, packId: string): string {
  switch (tab) {
    case "news":
      return publicPackPath(locale, packId);
    case "selection":
      return publicSelectionPath(locale, packId);
    case "calendar":
      return publicCalendarPath(locale, packId);
    case "digests":
      return publicDigestsPath(locale, packId);
    case "trends":
      return publicTrendsPath(locale, packId);
    case "method":
      return publicMethodPath(locale, packId);
    case "decision":
      return publicDecisionPath(locale, packId);
  }
}
