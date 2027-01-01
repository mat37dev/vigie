import { eq } from "drizzle-orm";
import { user } from "@/db/auth-schema";
import type { Db } from "@/db/client";
import type { DraftValues } from "./version";

/** Who saves a document, and from which version (`versionOf`) their text started; null when the form did not say. */
export type Editor = { userId: string; base: string | null };

/** What a save would have overwritten: the version of another member, for the one who was refused to choose. */
export type Conflict<V extends DraftValues> = {
  version: string;
  /** Null when unknown: saved before it was recorded, or by an account deleted since. */
  savedBy: string | null;
  savedAt: Date;
  published: boolean;
  /** The document as its form would show it. */
  saved: V;
};

type Stored = { version: string; updatedBy: string | null };

/**
 * Whether a save would overwrite a version its author has not seen. Only a version of someone else counts, so that a
 * member alone is never stopped, by a second tab or by an answer that was lost. An unknown author is someone else. To
 * call with the row locked: the answer must still hold when the save is written.
 */
export function overwrites(editor: Editor, stored: Stored): boolean {
  return editor.base !== stored.version && editor.userId !== stored.updatedBy;
}

/** The conflict of a refused save, with the name of who saved the version it would have overwritten. */
export async function describeConflict<V extends DraftValues>(
  db: Pick<Db, "select">,
  stored: Stored & { updatedAt: Date; published: boolean; saved: V },
): Promise<Conflict<V>> {
  const { version, updatedBy, updatedAt, published, saved } = stored;
  const [author] = updatedBy === null ? [] : await db.select({ name: user.name }).from(user).where(eq(user.id, updatedBy));
  return { version, savedBy: author?.name ?? null, savedAt: updatedAt, published, saved };
}

/** The version a form says it started from; null when it is not one, which then matches no version. */
export function parseBase(value: unknown): string | null {
  return typeof value === "string" && /^[0-9a-z]{1,10}-[0-9a-z]{1,7}$/.test(value) ? value : null;
}
