import { NextIntlClientProvider } from "next-intl";
import { getMessages } from "next-intl/server";
import type { ReactNode } from "react";
import type en from "../../messages/en.json";

type Props = {
  /** The top-level keys of the message files that the components running in the browser read below. */
  namespaces: readonly (keyof typeof en)[];
  children: ReactNode;
};

/**
 * Gives the components running in the browser their translations, and only theirs: what is listed here travels with
 * the page. One inside another replaces it, so the inner one lists all that its own part needs. For layouts only;
 * `tests/i18n/client-messages.test.ts` checks each list against the components.
 */
export async function ClientMessages({ namespaces, children }: Props) {
  const messages = await getMessages();
  return (
    <NextIntlClientProvider messages={Object.fromEntries(namespaces.map((name) => [name, messages[name]]))}>
      {children}
    </NextIntlClientProvider>
  );
}
