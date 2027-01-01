"use server";

import { getTranslations } from "next-intl/server";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getSessionUser, loginPath } from "@/auth/session";
import { getDb } from "@/db/client";
import { saveDigestCommand, type SaveDigestResult, startDigestCommand } from "@/digests/commands";
import { announceDigest } from "@/digests/discord";
import type { DigestLang } from "@/digests/fields";
import type { DigestFormValues } from "@/digests/form";
import { readDigestForm } from "@/digests/input";
import { digestPath, digestsPath } from "@/digests/paths";
import { formatWeek } from "@/digests/week";
import { parseLocale } from "@/inbox/params";
import { changePublicPages } from "@/public/expire";
import { siteOrigin } from "@/public/metadata";

/** The answer of a save, with what the form submitted. */
export type DigestActionState = SaveDigestResult & { values: DigestFormValues };

async function currentUser() {
  return getSessionUser(await headers());
}

/** The title and empty line of a new draft, in its own language, whatever the interface language. */
async function draftTexts(lang: DigestLang, packName: string, week: string) {
  const t = await getTranslations({ locale: lang, namespace: "Digests" });
  return { title: t("draftTitle", { pack: packName, date: formatWeek(week, lang) }), empty: t("draftEmpty") };
}

/** What the Discord message needs: the webhooks from the environment, and the message in the digest's language. */
function discordDeps() {
  return {
    env: process.env,
    fetch,
    log: (line: string) => console.error(line),
    origin: siteOrigin(),
    message: async (lang: DigestLang, values: { title: string; pack: string; url: string }) =>
      (await getTranslations({ locale: lang, namespace: "Digests" }))("discordMessage", values),
  };
}

/**
 * Starts this week's digest of a pack, or opens it when the week has one in that language, and goes to its
 * page. A caller without a session goes to the login page; a wrong pack or language back to the list.
 */
export async function startDigest(formData: FormData): Promise<void> {
  const locale = parseLocale(formData.get("locale"));
  const result = await startDigestCommand(
    { db: getDb(), getUser: currentUser, draftTexts, origin: siteOrigin(), now: () => new Date() },
    { pack: formData.get("pack"), lang: formData.get("lang") },
  );
  if (result.status === "forbidden") {
    redirect(loginPath(locale));
  }
  if (result.status === "invalid") {
    redirect(digestsPath(locale));
  }
  revalidatePath(`/${locale}/app/digests`);
  redirect(digestPath(locale, result.digestId));
}

/**
 * Saves a digest, publishing it when the publish button was pressed. The member stays on the page, which
 * re-renders with the new state; the values typed come back with the result, so a refused save loses nothing.
 * Shaped for `useActionState`: the previous state is not needed.
 */
export async function saveDigest(_previous: DigestActionState | null, formData: FormData): Promise<DigestActionState> {
  const locale = parseLocale(formData.get("locale"));
  const fields = readDigestForm(formData);
  const result = await changePublicPages(() =>
    saveDigestCommand(
      { db: getDb(), getUser: currentUser, now: () => new Date(), announce: (digest) => announceDigest(discordDeps(), digest) },
      {
        digest: formData.get("digest"),
        base: formData.get("base"),
        replaces: formData.has("replaces"),
        publish: formData.get("intent") === "publish",
        fields,
      },
    ),
  );
  if (result.status === "forbidden") {
    redirect(loginPath(locale));
  }
  // After a conflict too: the page follows the version of the other member, which the form may take up.
  if (result.status === "done" || result.status === "conflict") {
    revalidatePath(`/${locale}/app/digests`);
    revalidatePath(digestPath(locale, result.digestId));
  }
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  return {
    ...result,
    values: {
      title: text(fields.title),
      body: text(fields.body),
      lang: text(fields.lang),
      items: formData.getAll("items").filter((value): value is string => typeof value === "string"),
    },
  };
}
