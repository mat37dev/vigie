"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createArticleCommand, type CreateArticleResult, saveArticleCommand, type SaveArticleCommandResult } from "@/articles/commands";
import type { ArticleFormValues } from "@/articles/form";
import { readArticleForm } from "@/articles/input";
import { articlePath } from "@/articles/paths";
import { getSessionUser, loginPath } from "@/auth/session";
import { getDb } from "@/db/client";
import { parseLocale } from "@/inbox/params";
import { changePublicPages } from "@/public/expire";

/** The answer of a save, with what the form submitted. */
export type ArticleActionState = SaveArticleCommandResult & { values: ArticleFormValues };

/** A refused new article, with what was typed. */
export type NewArticleState = Extract<CreateArticleResult, { status: "invalid" }> & { values: { title: string; lang: string } };

async function currentUser() {
  return getSessionUser(await headers());
}

const text = (value: unknown) => (typeof value === "string" ? value : "");

/**
 * Starts an article in a pack and goes to its page. A caller without a session goes to the login page; a
 * refused title comes back to the form. Shaped for `useActionState`: the previous state is not needed.
 */
export async function createArticle(_previous: NewArticleState | null, formData: FormData): Promise<NewArticleState> {
  const locale = parseLocale(formData.get("locale"));
  const result = await createArticleCommand(
    { db: getDb(), getUser: currentUser, now: () => new Date() },
    { pack: formData.get("pack"), title: formData.get("title"), lang: formData.get("lang") },
  );
  if (result.status === "forbidden") {
    redirect(loginPath(locale));
  }
  if (result.status === "done") {
    revalidatePath(`/${locale}/app/articles`);
    redirect(articlePath(locale, result.articleId));
  }
  return { ...result, values: { title: text(formData.get("title")), lang: text(formData.get("lang")) } };
}

/**
 * Saves an article, publishing it when the publish button was pressed. The member stays on the page, which
 * re-renders with the new state; the values typed come back with the result, so a refused save loses nothing.
 */
export async function saveArticle(_previous: ArticleActionState | null, formData: FormData): Promise<ArticleActionState> {
  const locale = parseLocale(formData.get("locale"));
  const fields = readArticleForm(formData);
  const result = await changePublicPages(() =>
    saveArticleCommand(
      { db: getDb(), getUser: currentUser, now: () => new Date() },
      { article: formData.get("article"), base: formData.get("base"), publish: formData.get("intent") === "publish", fields },
    ),
  );
  if (result.status === "forbidden") {
    redirect(loginPath(locale));
  }
  // After a conflict too: the page follows the version of the other member, which the form may take up.
  if (result.status === "done" || result.status === "conflict") {
    revalidatePath(`/${locale}/app/articles`);
    revalidatePath(articlePath(locale, result.articleId));
  }
  return {
    ...result,
    values: {
      title: text(fields.title),
      // The slug as saved, which may have taken a number, or as typed when the save was refused.
      slug: result.status === "done" ? result.slug : fields.slug === undefined ? null : text(fields.slug),
      body: text(fields.body),
      lang: text(fields.lang),
      items: formData.getAll("items").filter((value): value is string => typeof value === "string"),
    },
  };
}
