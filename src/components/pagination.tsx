import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { button } from "./ui";

type Props = {
  locale: string;
  /** The page asked for, which may be past the last one. */
  page: number;
  lastPage: number;
  /** The address of a page of the same view. */
  pathFor: (page: number) => string;
};

/** Previous and next links around "Page x of y", shown only when there is more than one page. */
export async function Pagination({ locale, page, lastPage, pathFor }: Props) {
  if (lastPage <= 1) {
    return null;
  }
  const t = await getTranslations({ locale, namespace: "Pagination" });

  return (
    <nav className="mt-6 flex items-center justify-between gap-4 text-muted tabular-nums" aria-label={t("label")}>
      {page > 1 ? (
        <Link href={pathFor(Math.min(page - 1, lastPage))} rel="prev" className={button}>
          {t("previous")}
        </Link>
      ) : (
        <span />
      )}
      <span>{t("pageOf", { page: Math.min(page, lastPage), total: lastPage })}</span>
      {page < lastPage ? (
        <Link href={pathFor(page + 1)} rel="next" className={button}>
          {t("next")}
        </Link>
      ) : (
        <span />
      )}
    </nav>
  );
}

/** The link shown in place of the list when the page asked for is past the last one. */
export async function LastPageLink({ locale, href }: { locale: string; href: string }) {
  const t = await getTranslations({ locale, namespace: "Pagination" });
  return (
    <p>
      <Link href={href}>{t("lastPage")}</Link>
    </p>
  );
}
