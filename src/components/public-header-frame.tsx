import Link from "next/link";
import type { ReactNode } from "react";
import { publicHomePath, publicSiteMethodPath } from "@/public/params";
import { SiteHeader } from "./site-header";
import { navLink } from "./ui";

/** The page a public header marks as current. A pack page marks no link: its own tab bar names the pack. */
export type PublicHeaderCurrent = "home" | "method" | "packs";

type Props = {
  locale: string;
  current?: PublicHeaderCurrent;
  labels: { wordmark: string; navigation: string; home: string; method: string; memberArea: string };
  /** The links of the packs, between the home page and the method. */
  children?: ReactNode;
};

/**
 * The header of the pages readable without an account, without what it takes from the database: the error page
 * shows it as it is, the others through `PublicHeader`.
 */
export function PublicHeaderFrame({ locale, current, labels, children }: Props) {
  return (
    <SiteHeader locale={locale} homeLabel={labels.wordmark}>
      <nav className="flex flex-wrap gap-x-6" aria-label={labels.navigation}>
        <Link href={publicHomePath(locale)} aria-current={current === "home" ? "page" : undefined} className={navLink}>
          {labels.home}
        </Link>
        {children}
        <Link
          href={publicSiteMethodPath(locale)}
          aria-current={current === "method" ? "page" : undefined}
          className={navLink}
        >
          {labels.method}
        </Link>
      </nav>
      <p className="m-0 ml-auto flex items-center">
        <Link
          href={`/${locale}/login`}
          className="inline-flex min-h-11 items-center text-[0.9375rem] text-muted underline underline-offset-[0.15em] hover:text-ink"
        >
          {labels.memberArea}
        </Link>
      </p>
    </SiteHeader>
  );
}
