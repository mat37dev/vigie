"use client";

import { signOut } from "@/app/[locale]/app/actions";
import { markSignOut } from "@/drafts/keeper";

type Props = { locale: string; memberId: string; label: string };

/** The sign-out button. The local drafts are erased once the session is over, by the login page that follows. */
export function SignOutForm({ locale, memberId, label }: Props) {
  return (
    <form
      action={signOut}
      // Known to the forms with a draft, which ask before their text is lost.
      data-sign-out
      onSubmit={() => {
        try {
          markSignOut(window.sessionStorage, memberId, Date.now());
        } catch {
          // Forbidden storage: there is no draft to erase either.
        }
      }}
      className="flex items-center"
    >
      <input type="hidden" name="locale" value={locale} />
      <button
        type="submit"
        className="inline-flex min-h-11 cursor-pointer items-center border-0 bg-transparent p-0 text-[0.9375rem] text-muted underline underline-offset-[0.15em] hover:text-ink"
      >
        {label}
      </button>
    </form>
  );
}
