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
    <header className="masthead">
      <div className="masthead-inner">
        <Link href={`/${locale}`} className="wordmark" aria-label={homeLabel}>
          Vigie
        </Link>
        {children}
      </div>
    </header>
  );
}
