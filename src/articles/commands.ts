import { type Conflict, parseBase } from "@/drafts/conflict";
import type { CommandDeps } from "@/inbox/commands";
import { parseItemId } from "@/inbox/params";
import { parsePackId } from "@/public/params";
import { getPublicPack } from "@/public/queries";
import type { ArticleErrors } from "./fields";
import type { ArticleFormValues } from "./form";
import { parseArticle, parseNewArticle, type RawArticleInput } from "./input";
import { type ArticleOutcome, createArticle, saveArticle } from "./queries";
import { slugify } from "./slug";

export type ArticleDeps = CommandDeps & { now: () => Date };

export type CreateArticleResult =
  | { status: "forbidden" }
  | { status: "invalid"; errors?: ArticleErrors }
  | { status: "done"; articleId: number };

/**
 * Starts an article in a pack for a signed-in member: a draft with its title, its language and a slug made
 * from the title, numbered when the pack has it already. The text is written on the article's own page.
 */
export async function createArticleCommand(
  deps: ArticleDeps,
  input: { pack: unknown; title: unknown; lang: unknown },
): Promise<CreateArticleResult> {
  // The session first, like every command: nothing is read for an anonymous caller.
  const user = await deps.getUser();
  if (!user) {
    return { status: "forbidden" };
  }
  const packId = parsePackId(input.pack);
  if (packId === null) {
    return { status: "invalid" };
  }
  const parsed = parseNewArticle(input);
  if (!parsed.ok) {
    return { status: "invalid", errors: parsed.errors };
  }
  const pack = await getPublicPack(deps.db, packId);
  if (!pack) {
    return { status: "invalid" };
  }
  const { title, lang } = parsed.article;
  const { id } = await createArticle(
    deps.db,
    { packId: pack.id, title, lang, slug: slugify(title), authorId: user.id },
    deps.now(),
  );
  return { status: "done", articleId: id };
}

export type SaveArticleCommandResult =
  | { status: "forbidden" }
  | { status: "invalid"; errors?: ArticleErrors }
  | { status: "missing" }
  /** Refused: another member saved the article since the version the form started from. */
  | { status: "conflict"; articleId: number; conflict: Conflict<ArticleFormValues> }
  | { status: "unchanged"; articleId: number; version: string }
  | { status: "done"; articleId: number; outcome: ArticleOutcome; slug: string; version: string };

/**
 * Saves an article for a signed-in member, and publishes it with `publish`. Any member may edit any article,
 * like the sheets and the digests; `base` is the version their text started from. The cited items may be any retained item of the article's pack.
 */
export async function saveArticleCommand(
  deps: ArticleDeps,
  input: { article: unknown; base?: unknown; publish: boolean; fields: RawArticleInput },
): Promise<SaveArticleCommandResult> {
  const user = await deps.getUser();
  if (!user) {
    return { status: "forbidden" };
  }
  const articleId = parseItemId(input.article);
  if (articleId === null) {
    return { status: "invalid" };
  }
  const parsed = parseArticle(input.fields, input.publish);
  if (!parsed.ok) {
    return { status: "invalid", errors: parsed.errors };
  }
  const result = await saveArticle(deps.db, articleId, parsed.article, input.publish, deps.now(), { userId: user.id, base: parseBase(input.base) });
  switch (result.status) {
    case "done":
      return { status: "done", articleId, outcome: result.outcome, slug: result.slug, version: result.version };
    case "unchanged":
    case "conflict":
      return { ...result, articleId };
    case "missing":
      return { status: "missing" };
    case "unknown_items":
      return { status: "invalid", errors: { items: "invalid" } };
    case "taken":
      return { status: "invalid", errors: { slug: "taken" } };
  }
}
