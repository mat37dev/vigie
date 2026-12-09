/*
 * The limits of a review note. This module imports nothing, so the review form, which runs in the browser,
 * and the database schema can both use it.
 */

/** Longest note a member can write when asking for a review of a sheet, or when answering one. */
export const REVIEW_NOTE_MAX_LENGTH = 300;

/** Why a note was refused. */
export const REVIEW_ERROR_CODES = ["too_long"] as const;
export type ReviewErrorCode = (typeof REVIEW_ERROR_CODES)[number];

export type ReviewErrors = { note?: ReviewErrorCode };
