import Link from "next/link";
import type { ReactNode } from "react";

type Props = {
  locale: string;
  /** Accessible name of the wordmark link, which leads to the home page. */
  homeLabel: string;
  /** Navigation shown on the right of the wordmark. */
  children?: ReactNode;
};

/** The bar at the top of every page: the wordmark, then the page's navigation. */
export function SiteHeader({ locale, homeLabel, children }: Props) {
  return (
    <header className="border-b border-line bg-surface">
      <div className="mx-auto flex min-h-16 max-w-page flex-wrap items-stretch gap-x-8 px-6 max-sm:gap-x-5 max-sm:px-4">
        <Link
          href={`/${locale}`}
          aria-label={homeLabel}
          className="inline-flex items-center font-mark text-[2rem] leading-none font-extrabold text-ink no-underline"
        >
          Vigie
        </Link>
        {children}
      </div>
    </header>
  );
}
