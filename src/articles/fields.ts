/*
 * The fields of an article and their limits. This module imports nothing, so the article form, which runs in
 * the browser, and the database schema can both use it.
 */

/** Longest body of an article, in characters of Markdown. */
export const ARTICLE_BODY_MAX_LENGTH = 60_000;

/** Longest title of an article. */
export const ARTICLE_TITLE_MAX_LENGTH = 200;

/** Longest slug, the last part of the article's public address. */
export const ARTICLE_SLUG_MAX_LENGTH = 100;

/** Most items an article may cite: enough for a long read, few enough for one list under it. */
export const ARTICLE_MAX_ITEMS = 50;

/** An article is written in one of the interface languages. */
export const ARTICLE_LANGS = ["fr", "en"] as const;
export type ArticleLang = (typeof ARTICLE_LANGS)[number];

/** A draft is seen by members only; a published article has a public page. */
export const ARTICLE_STATES = ["draft", "published"] as const;
export type ArticleState = (typeof ARTICLE_STATES)[number];

/** Why a field of the article form was refused. */
export const ARTICLE_ERROR_CODES = ["required", "too_long", "invalid", "taken", "too_many"] as const;
export type ArticleErrorCode = (typeof ARTICLE_ERROR_CODES)[number];

/** The fields of the form that can carry an error. */
export const ARTICLE_FIELDS = ["title", "slug", "lang", "body", "items"] as const;
export type ArticleField = (typeof ARTICLE_FIELDS)[number];

export type ArticleErrors = Partial<Record<ArticleField, ArticleErrorCode>>;
