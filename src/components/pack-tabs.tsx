import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { publicDigestsPath } from "@/digests/paths";
import { localized } from "@/inbox/format";
import {
  type PackTab,
  PACK_TABS,
  publicCalendarPath,
  publicMethodPath,
  publicPackPath,
  publicSelectionPath,
  publicTrendsPath,
  tabCurrent,
} from "@/public/params";
import type { PublicPack } from "@/public/queries";
import { tab } from "./ui";

function pathOf(target: PackTab, locale: string, packId: string): string {
  switch (target) {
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
  }
}

/** The pack's name and its tabs, at the top of each of its public pages; the current tab is marked. */
export async function PackTabs({
  locale,
  pack,
  current,
  under,
}: {
  locale: string;
  pack: PublicPack;
  current: PackTab;
  /** Set on a page that sits under the current tab without being it, such as the articles under the digests. */
  under?: boolean;
}) {
  const t = await getTranslations({ locale, namespace: "PackTabs" });
  const name = localized(pack.config.name, locale);

  return (
    <nav aria-label={t("label", { name })} className="mb-6 border-b border-line">
      <p className="mt-0 mb-1 text-sm font-bold tracking-[0.06em] text-muted uppercase">
        <Link href={publicPackPath(locale, pack.id)} className="text-muted no-underline hover:text-ink">
          {name}
        </Link>
      </p>
      <ul className="m-0 flex list-none flex-wrap gap-x-6 p-0">
        {PACK_TABS.map((target) => (
          <li key={target}>
            <Link
              href={pathOf(target, locale, pack.id)}
              aria-current={tabCurrent(target, current, { under })}
              data-tab={target}
              className={tab}
            >
              {t(target)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
