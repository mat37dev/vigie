"use client";

import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { Notice } from "@/components/notice";
import { button, buttonPrimary } from "@/components/ui";
import { todayPath } from "@/today/paths";

/** What replaces a page of the member area that failed, under the header of the area. */
export default function MemberError({ retry }: { error: unknown; retry: () => void }) {
  const locale = useLocale();
  const t = useTranslations("ErrorPage");

  return (
    <Notice title={t("title")} text={t("text")}>
      <button type="button" onClick={retry} className={buttonPrimary}>
        {t("retry")}
      </button>
      <Link href={todayPath(locale)} className={button}>
        {t("today")}
      </Link>
    </Notice>
  );
}
