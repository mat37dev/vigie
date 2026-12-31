"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getSessionUser, loginPath } from "@/auth/session";
import { getDb } from "@/db/client";
import { rescueCommand, reviewSampleCommand } from "@/filter-sample/commands";
import { filterSamplePath } from "@/filter-sample/paths";
import { parseLocale } from "@/inbox/params";
import { changePublicPages } from "@/public/expire";

/**
 * Moves an item of the sample to the inbox, as a miss of the filter. The page renders again in place. An item of an
 * official source also joins the public feed, hence the expiry of the public pages.
 */
export async function rescue(formData: FormData): Promise<void> {
  const locale = parseLocale(formData.get("locale"));
  const deps = { db: getDb(), getUser: async () => getSessionUser(await headers()) };
  const result = await changePublicPages(() => rescueCommand(deps, { item: formData.get("item") }));
  if (result.status === "forbidden") {
    redirect(loginPath(locale));
  }
  // The header of every private page counts the items to sort.
  revalidatePath(`/${locale}/app`, "layout");
}

/** Marks the sample the member has before them reviewed. Only the members see it: the public pages do not change. */
export async function reviewWeek(formData: FormData): Promise<void> {
  const locale = parseLocale(formData.get("locale"));
  const deps = { db: getDb(), getUser: async () => getSessionUser(await headers()) };
  const result = await reviewSampleCommand(deps, { pack: formData.get("pack"), week: formData.get("week") });
  if (result.status === "forbidden") {
    redirect(loginPath(locale));
  }
  revalidatePath(filterSamplePath(locale));
}
