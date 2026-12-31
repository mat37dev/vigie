/*
 * The local drafts of the article, digest and sheet forms: what a member typed and has not saved, kept in the storage
 * of the browser so that a closed tab, a crash or an expired session loses nothing. A draft is only ever offered back,
 * never applied by itself. The storage may be full, forbidden or hold anything: no function here throws for it.
 */

type DraftValue = string | string[] | boolean | null;

/** The fields of a form, as text, a box as a flag; a field the form does not send is null. */
export type DraftValues = Record<string, DraftValue>;

export type DraftKind = "article" | "digest" | "new-article" | "sheet";

type Draft<V> = {
  /** The version of the document the text starts from, see `versionOf`. */
  base: string;
  savedAt: number;
  values: V;
  /** A draft still offered when this one was typed. */
  earlier?: Draft<V>;
};

/** What the form says of a draft it offers. */
export type DraftOffer = {
  savedAt: number;
  /** The document was saved after the version the draft starts from. */
  outdated: boolean;
};

const PREFIX = "vigie.draft";
const SIGN_OUT_KEY = "vigie.signing-out";

/** How long a sign-out may take; past it, a visit to the login page is not the end of that sign-out. */
const SIGN_OUT_MS = 60_000;

/** The latest moment a date can hold. */
const MAX_TIME = 8.64e15;

const memberPrefix = (memberId: string) => `${PREFIX}:${memberId}:`;

/** One key per member and per document; a new article has one per pack. */
export function draftKey(memberId: string, kind: DraftKind, id: number | string): string {
  return `${memberPrefix(memberId)}${kind}:${id}`;
}

/** The value as the server keeps it: `\n` line ends, no outer spaces. Two texts that differ only there are the same. */
function plain(value: DraftValue): DraftValue {
  return typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim() : value;
}

function fingerprint(values: DraftValues): string {
  return JSON.stringify(
    Object.keys(values)
      .sort()
      .map((name) => [name, plain(values[name])]),
  );
}

/** A short mark of what the server holds, which changes with each save that changes something. */
function versionOf(values: DraftValues, published: boolean): string {
  const text = `${published}${fingerprint(values)}`;
  // FNV-1a, with the length: enough to tell two versions of one document apart.
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  }
  return `${text.length.toString(36)}-${(hash >>> 0).toString(36)}`;
}

/** The stored values with the fields of the form, or null when one is missing or is not what the form expects. */
function readValues<V extends DraftValues>(stored: unknown, like: V): V | null {
  if (typeof stored !== "object" || stored === null) {
    return null;
  }
  const source = stored as Record<string, unknown>;
  const values: DraftValues = {};
  for (const [name, expected] of Object.entries(like)) {
    const value = source[name];
    if (expected === null) {
      // The form no longer sends this field, such as the address of an article published since.
      values[name] = null;
    } else if (Array.isArray(expected)) {
      if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
        return null;
      }
      values[name] = value;
    } else if (typeof value === typeof expected) {
      values[name] = value as string | boolean;
    } else {
      return null;
    }
  }
  return values as V;
}

function readDraft<V extends DraftValues>(stored: unknown, like: V): Draft<V> | null {
  if (typeof stored !== "object" || stored === null) {
    return null;
  }
  const { base, savedAt, values, earlier } = stored as Record<string, unknown>;
  const read = readValues(values, like);
  if (typeof base !== "string" || typeof savedAt !== "number" || !(Math.abs(savedAt) <= MAX_TIME) || read === null) {
    return null;
  }
  return { base, savedAt, values: read, earlier: readDraft(earlier, like) ?? undefined };
}

/** The draft of one open form: when to store it, when to offer it, when to erase it. */
export class DraftKeeper<V extends DraftValues> {
  /** The values last known to be on the server: anything else in the form is unsaved. */
  #saved: V;
  /** The version the page shows, and the one the text of the form starts from. */
  #version: string;
  #base: string;
  #offer: Draft<V> | null = null;
  /** The values last stored by this form, so that an idle form does not write again. */
  #written: string | null = null;
  /** This form has a draft in the storage. */
  #stored = false;
  /** A save went through, and the page has not followed with the new version yet. */
  #awaitsVersion = false;

  constructor(
    private readonly storage: () => Storage,
    private readonly key: string,
    saved: V,
    published: boolean,
    private readonly now: () => number = Date.now,
  ) {
    this.#saved = saved;
    this.#version = this.#base = versionOf(saved, published);
  }

  /** The draft to offer, if there is one. */
  get offer(): DraftOffer | null {
    return this.#offer && { savedAt: this.#offer.savedAt, outdated: this.#offer.base !== this.#version };
  }

  isDirty(values: V): boolean {
    return fingerprint(values) !== fingerprint(this.#saved);
  }

  /**
   * To call when the form shows, the first time or again after a visit elsewhere, with what it holds. Looks for a
   * draft to offer. `startAgain` says that the draft of this form was erased meanwhile (its text was saved from
   * another page, or the member signed out), so the fields must go back to the saved values.
   */
  open(values: V): { startAgain: boolean } {
    const draft = this.#read();
    this.#written = null;
    if (draft === null) {
      const startAgain = this.#stored;
      this.#offer = null;
      this.#stored = false;
      if (startAgain) {
        this.#base = this.#version;
      }
      return { startAgain };
    }
    if (this.isDirty(values) && fingerprint(draft.values) === fingerprint(values)) {
      // Already in the form, which was only hidden.
      this.#offer = draft.earlier ?? null;
      this.#stored = true;
    } else if (this.isDirty(draft.values)) {
      this.#offer = draft;
    } else {
      this.#offer = draft.earlier ?? null;
      this.#putBackOffer();
    }
    return { startAgain: false };
  }

  /**
   * Stores what the form holds when it is not saved, and erases the draft when it no longer differs. Returns
   * whether nothing would be lost by leaving now.
   */
  keep(values: V): boolean {
    if (!this.isDirty(values)) {
      if (this.#stored) {
        this.#putBackOffer();
      }
      return true;
    }
    const mark = fingerprint(values);
    if (mark === this.#written) {
      return true;
    }
    const written = this.#write({ base: this.#base, savedAt: this.now(), values, earlier: this.#offer ?? undefined });
    this.#written = written ? mark : null;
    this.#stored ||= written;
    return written;
  }

  /** Takes up the offered draft: returns the values to put in the form. They stay unsaved, and stay stored. */
  restore(): V {
    const draft = this.#offer;
    if (draft === null) {
      return this.#saved;
    }
    this.#offer = null;
    this.#base = draft.base;
    this.#written = null;
    this.#stored = true;
    return draft.values;
  }

  /** Deletes the offered draft; one older than it, if any, is offered next. */
  discard(values: V): void {
    this.#offer = this.#offer?.earlier ?? null;
    this.#putBackOffer();
    this.keep(values);
  }

  /**
   * The server accepted a save of `saved`. The draft is erased, except what was typed while the save was on its
   * way. `changed` is false when the server had nothing to write.
   */
  answered(saved: V, changed: boolean, values: V): void {
    this.#saved = saved;
    this.#offer = null;
    this.#awaitsVersion = changed;
    this.#putBackOffer();
    this.keep(values);
  }

  /**
   * The server accepted a save of `saved`, and leads to another page: the draft is erased. What was typed since is
   * stored by the `keep` of the page that closes. The version just saved is not awaited as in `answered`: this form
   * may show again much later, or never, and then starts again from what the server holds.
   */
  savedAndLeft(saved: V, published: boolean): void {
    this.#saved = saved;
    this.#version = this.#base = versionOf(saved, published);
    this.#offer = null;
    this.#putBackOffer();
  }

  /**
   * The page brings the document as the server holds it now. Returns whether the fields must start again from it:
   * someone else saved it, and nothing is typed here. What is typed is never replaced.
   */
  refreshed(saved: V, published: boolean, values: V): boolean {
    const version = versionOf(saved, published);
    if (version === this.#version) {
      return false;
    }
    this.#version = version;
    if (this.#awaitsVersion) {
      this.#awaitsVersion = false;
      this.#base = version;
      this.#written = null;
      return false;
    }
    if (this.isDirty(values)) {
      return false;
    }
    this.#saved = saved;
    this.#base = version;
    return true;
  }

  /** Leaves in the storage the offered draft alone, or nothing. */
  #putBackOffer(): void {
    this.#written = null;
    this.#stored = false;
    if (this.#offer) {
      this.#write(this.#offer);
      return;
    }
    try {
      this.storage().removeItem(this.key);
    } catch {
      // Forbidden storage: nothing was stored either.
    }
  }

  #read(): Draft<V> | null {
    try {
      return readDraft(JSON.parse(this.storage().getItem(this.key) ?? "null"), this.#saved);
    } catch {
      return null;
    }
  }

  #write(draft: Draft<V>): boolean {
    try {
      this.storage().setItem(this.key, JSON.stringify(draft));
      return true;
    } catch {
      return false;
    }
  }
}

/** The keys of a member's drafts that start with `prefix`. */
function keysOf(storage: Storage, prefix: string): string[] {
  return Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter((key) => key !== null && key.startsWith(prefix)) as string[];
}

/** Erases every draft of a member. */
export function clearDrafts(storage: Storage, memberId: string): void {
  for (const key of keysOf(storage, memberPrefix(memberId))) {
    storage.removeItem(key);
  }
}

/**
 * Remembers, for this tab, that the member asked to sign out. The drafts are erased by the page that follows, once
 * the server has ended the session: a sign-out that fails, or a session that expires, keeps them.
 */
export function markSignOut(session: Storage, memberId: string, now: number): void {
  session.setItem(SIGN_OUT_KEY, JSON.stringify({ memberId, at: now }));
}

/** On the login page: erases the drafts of the member who just signed out, if someone did. */
export function forgetSignedOutDrafts(session: Storage, storage: Storage, now: number): void {
  const mark = session.getItem(SIGN_OUT_KEY);
  if (mark === null) {
    return;
  }
  session.removeItem(SIGN_OUT_KEY);
  const { memberId, at } = JSON.parse(mark) as { memberId: string; at: number };
  if (now - at <= SIGN_OUT_MS) {
    clearDrafts(storage, memberId);
  }
}

/**
 * Creating an article leads to its page, not back to the form that asked for it: that page erases the draft of the
 * new article, known by its title.
 */
export function dropNewArticleDraft(storage: Storage, memberId: string, title: string): void {
  for (const key of keysOf(storage, draftKey(memberId, "new-article", ""))) {
    try {
      const draft = readDraft(JSON.parse(storage.getItem(key) ?? "null"), { title: "" });
      if (draft?.values.title.trim() === title.trim()) {
        storage.removeItem(key);
      }
    } catch {
      // Unreadable: it is never offered.
    }
  }
}
