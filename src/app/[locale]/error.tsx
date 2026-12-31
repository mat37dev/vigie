"use client";

import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Notice } from "@/components/notice";
import { PublicHeaderFrame } from "@/components/public-header-frame";
import { button, buttonPrimary } from "@/components/ui";
import { enclosingPackPath } from "@/public/enclosing-pack";
import { publicHomePath } from "@/public/params";

/**
 * What replaces a page that failed. It says nothing of the error, which the server logged, and its header has no
 * pack links: reading them may be what failed.
 */
export default function PublicError({ retry }: { error: unknown; retry: () => void }) {
  const locale = useLocale();
  const t = useTranslations("ErrorPage");
  const header = useTranslations("Header");
  const pub = useTranslations("Public");
  const packPath = enclosingPackPath(usePathname());

  return (
    <>
      <PublicHeaderFrame
        locale={locale}
        labels={{
          wordmark: header("home"),
          navigation: pub("navigation"),
          home: pub("home"),
          method: pub("method"),
          memberArea: pub("memberArea"),
        }}
      />
      <Notice title={t("title")} text={t("text")}>
        <button type="button" onClick={retry} className={buttonPrimary}>
          {t("retry")}
        </button>
        <Link href={publicHomePath(locale)} className={button}>
          {t("home")}
        </Link>
        {packPath ? (
          <Link href={packPath} className={button}>
            {t("pack")}
          </Link>
        ) : null}
      </Notice>
    </>
  );
}
