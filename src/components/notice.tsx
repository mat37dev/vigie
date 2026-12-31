import type { ReactNode } from "react";
import { pageFrame, pageTitle } from "./ui";

/** A page that only has a short message and ways out: not found, or in error. */
export function Notice({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  return (
    <main className={`${pageFrame} flex-1 pt-14 pb-16 max-sm:pt-10`}>
      <h1 className={pageTitle}>{title}</h1>
      <p className="mt-3 mb-0 max-w-lede text-[1.125rem] leading-[1.45]">{text}</p>
      <div className="mt-8 flex flex-wrap gap-3">{children}</div>
    </main>
  );
}
