"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getSessionUser, loginPath } from "@/auth/session";
import { getDb } from "@/db/client";
import type { ItemState } from "@/db/schema";
import { parseLocale } from "@/inbox/params";
import { addManualCommand, fillTitleCommand } from "@/manual/commands";
import type { ManualErrors, ManualFormValues } from "@/manual/fields";
import { manualFormFromData, readManualForm } from "@/manual/input";
import { fetchPageTitle } from "@/manual/page-title";
import { afterAddPath } from "@/manual/paths";
import { changePublicPages } from "@/public/expire";

/**
 * What the form gets back when it stays on the page, always with the values to show: the ones typed, with the
 * title replaced when it was read from the page.
 */
export type AddLinkState = { values: ManualFormValues } & (
  | { status: "invalid"; errors: ManualErrors }
  | { status: "duplicate"; itemId: number; state: ItemState }
  | { status: "title" }
  | { status: "title_failed" }
);

async function getUser() {
  return getSessionUser(await headers());
}

/**
 * The form's only action. The "fill the title" button sends `intent=title`: the title is read from the page
 * and the form comes back with it. Otherwise the item is added and the member goes back to the form's
 * `returnTo`, showing the new item; a refused item comes back with its error codes, or the place where the
 * address is already stored, and the values typed. Shaped for `useActionState`: the previous state is not needed.
 */
export async function addLink(_previous: AddLinkState | null, formData: FormData): Promise<AddLinkState> {
  const locale = parseLocale(formData.get("locale"));
  const raw = readManualForm(formData);
  const values = manualFormFromData(formData);

  if (formData.get("intent") === "title") {
    const result = await fillTitleCommand({ getUser, fetchTitle: (url) => fetchPageTitle(url) }, raw);
    if (result.status === "forbidden") {
      redirect(loginPath(locale));
    }
    if (result.status === "title") {
      return { status: "title", values: { ...values, title: result.title } };
    }
    return result.status === "invalid" ? { ...result, values } : { status: "title_failed", values };
  }

  const result = await changePublicPages(() => addManualCommand({ db: getDb(), getUser }, raw));
  if (result.status === "forbidden") {
    redirect(loginPath(locale));
  }
  if (result.status === "invalid" || result.status === "duplicate") {
    return { ...result, values };
  }
  revalidatePath(`/${locale}/app/inbox`);
  revalidatePath(`/${locale}/app/sources`);
  redirect(afterAddPath(formData.get("returnTo"), locale, values.pack, result.status));
}
