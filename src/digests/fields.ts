/*
 * The fields of a digest and their limits. This module imports nothing, so the digest form, which runs in the
 * browser, and the database schema can both use it.
 */

/** Longest body of a digest, in characters of Markdown. */
export const DIGEST_BODY_MAX_LENGTH = 20_000;

/** Longest title of a digest. */
export const DIGEST_TITLE_MAX_LENGTH = 200;

/** A digest is written in one of the interface languages. */
export const DIGEST_LANGS = ["fr", "en"] as const;
export type DigestLang = (typeof DIGEST_LANGS)[number];

/** A draft is seen by members only; a published digest has a public page. */
export const DIGEST_STATES = ["draft", "published"] as const;
export type DigestState = (typeof DIGEST_STATES)[number];

/** Why a field of the digest form was refused. */
export const DIGEST_ERROR_CODES = ["required", "too_long", "invalid", "taken"] as const;
export type DigestErrorCode = (typeof DIGEST_ERROR_CODES)[number];

/** The fields of the form that can carry an error. */
export const DIGEST_FIELDS = ["title", "lang", "body", "items"] as const;
export type DigestField = (typeof DIGEST_FIELDS)[number];

export type DigestErrors = Partial<Record<DigestField, DigestErrorCode>>;
