import { beforeEach, describe, expect, it } from "vitest";
import { clearDrafts, draftKey, DraftKeeper, dropNewArticleDraft, forgetSignedOutDrafts, markSignOut } from "@/drafts/keeper";
import { versionOf } from "@/drafts/version";

/** A storage like the browser's; `full` makes writing fail, as when the quota is reached. */
class FakeStorage implements Storage {
  readonly entries = new Map<string, string>();
  full = false;
  get length() {
    return this.entries.size;
  }
  key(index: number) {
    return [...this.entries.keys()][index] ?? null;
  }
  getItem(key: string) {
    return this.entries.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    if (this.full) {
      throw new DOMException("full", "QuotaExceededError");
    }
    this.entries.set(key, value);
  }
  removeItem(key: string) {
    this.entries.delete(key);
  }
  clear() {
    this.entries.clear();
  }
}

type Values = { title: string; slug: string | null; body: string; items: string[] };

const KEY = draftKey("ada", "article", 4);
const saved: Values = { title: "Title", slug: "title", body: "One", items: ["12"] };
const typed: Values = { ...saved, body: "One and two" };
const later: Values = { ...saved, body: "Rewritten by someone else" };

let storage: FakeStorage;
let clock: number;
const open = (from: Values = saved, published = false) => new DraftKeeper<Values>(() => storage, KEY, from, published, () => clock);

beforeEach(() => {
  storage = new FakeStorage();
  clock = 1_000;
});

describe("draftKey", () => {
  it("is one per member and per document", () => {
    const keys = [draftKey("ada", "article", 4), draftKey("bob", "article", 4), draftKey("ada", "digest", 4), draftKey("ada", "new-article", "salesforce")];

    expect(new Set(keys).size).toBe(4);
  });
});

describe("DraftKeeper", () => {
  it("keeps what is not saved and offers it when the form opens again", () => {
    const first = open();
    expect(first.open(saved)).toEqual({ startAgain: false });
    expect(first.keep(typed)).toBe(true);

    const second = open();
    second.open(saved);

    expect(second.offer).toEqual({ savedAt: 1_000, outdated: false });
    expect(second.restore()).toEqual(typed);
    expect(second.offer).toBeNull();
    // Restored, not saved: it is still a draft, and still unsaved.
    expect(second.isDirty(typed)).toBe(true);
    expect(storage.length).toBe(1);
  });

  it("stores nothing while nothing changed, whatever the line ends and the outer spaces", () => {
    const keeper = open({ ...saved, body: "One\nTwo" });
    keeper.open(saved);
    keeper.keep({ ...saved, title: " Title ", body: "One\r\nTwo\n" });

    expect(keeper.isDirty({ ...saved, body: "One\r\nTwo\n" })).toBe(false);
    expect(storage.length).toBe(0);
  });

  it("drops its draft when the change is undone by hand", () => {
    const keeper = open();
    keeper.open(saved);
    keeper.keep(typed);
    keeper.keep(saved);

    expect(storage.length).toBe(0);
  });

  it("notices an item added, removed or moved", () => {
    const keeper = open({ ...saved, items: ["12", "13"] });

    expect(keeper.isDirty({ ...saved, items: ["13", "12"] })).toBe(true);
    expect(keeper.isDirty({ ...saved, items: ["12"] })).toBe(true);
    expect(keeper.isDirty({ ...saved, items: ["12", "13"] })).toBe(false);
  });

  it("says a draft is outdated when the document was saved since", () => {
    open().keep(typed);

    const keeper = open(later);
    keeper.open(later);
    expect(keeper.offer).toEqual({ savedAt: 1_000, outdated: true });

    // Taken up and left again without saving: it still starts from the older version.
    keeper.restore();
    clock = 2_000;
    keeper.keep({ ...typed, body: "One, two and three" });
    const next = open(later);
    next.open(later);
    expect(next.offer).toEqual({ savedAt: 2_000, outdated: true });
  });

  it("says so too when it was only published since, and leaves the address alone", () => {
    open().keep({ ...typed, slug: "another-address" });

    const keeper = open({ ...saved, slug: null }, true);
    keeper.open({ ...saved, slug: null });

    expect(keeper.offer?.outdated).toBe(true);
    expect(keeper.restore()).toEqual({ ...typed, slug: null });
  });

  it("does not offer a draft that is what was saved, and drops it", () => {
    open().keep(typed);
    const keeper = open(typed);
    keeper.open(typed);

    expect(keeper.offer).toBeNull();
    expect(storage.length).toBe(0);
  });

  it("does not offer what the form already shows, as when the page was only hidden", () => {
    const keeper = open();
    keeper.open(saved);
    keeper.keep(typed);

    expect(keeper.open(typed)).toEqual({ startAgain: false });
    expect(keeper.offer).toBeNull();
    expect(storage.length).toBe(1);
  });

  it("starts again from the saved text when its draft was erased while the page was hidden", () => {
    const keeper = open();
    keeper.open(saved);
    keeper.keep(typed);
    clearDrafts(storage, "ada");

    expect(keeper.open(typed)).toEqual({ startAgain: true });
  });

  it("keeps an offered draft while something else is typed, until the member answers", () => {
    open().keep(typed);
    const keeper = open();
    keeper.open(saved);
    clock = 2_000;
    keeper.keep({ ...saved, body: "x" });

    // Left there: the last text is offered first, then the older one.
    const next = open();
    next.open(saved);
    expect(next.offer).toEqual({ savedAt: 2_000, outdated: false });
    next.discard(saved);
    expect(next.offer).toEqual({ savedAt: 1_000, outdated: false });
    expect(next.restore()).toEqual(typed);
  });

  it("puts the offered draft back alone when what was typed beside it is undone", () => {
    open().keep(typed);
    const keeper = open();
    keeper.open(saved);
    keeper.keep({ ...saved, body: "x" });
    keeper.keep(saved);

    const next = open();
    next.open(saved);
    expect(next.offer?.savedAt).toBe(1_000);
    expect(next.restore()).toEqual(typed);
  });

  it("deletes a discarded draft, and keeps what was typed meanwhile", () => {
    open().keep(typed);
    const keeper = open();
    keeper.open(saved);
    keeper.discard(saved);
    expect(keeper.offer).toBeNull();
    expect(storage.length).toBe(0);

    open().keep(typed);
    const other = open();
    other.open(saved);
    other.discard({ ...saved, body: "x" });
    const next = open();
    next.open(saved);
    expect(next.restore().body).toBe("x");
  });

  it("erases the draft once saved, and starts from the new version", () => {
    const keeper = open();
    keeper.open(saved);
    keeper.keep(typed);
    keeper.answered(typed, versionOf(typed, false), typed);
    expect(storage.length).toBe(0);
    expect(keeper.isDirty(typed)).toBe(false);

    // The page follows with the version just saved: the fields already show it.
    expect(keeper.refreshed(typed, false, typed)).toBe(false);
    keeper.keep({ ...typed, title: "Another" });
    const next = open(typed);
    next.open(typed);
    expect(next.offer?.outdated).toBe(false);
  });

  it("keeps what was typed while the save was on its way", () => {
    const keeper = open();
    keeper.open(saved);
    const more = { ...typed, body: "One, two and three" };
    keeper.answered(typed, versionOf(typed, false), more);

    expect(keeper.isDirty(more)).toBe(true);
    expect(keeper.refreshed(typed, false, more)).toBe(false);
    keeper.keep(more);
    const next = open(typed);
    next.open(typed);
    expect(next.offer?.outdated).toBe(false);
    expect(next.restore()).toEqual(more);
  });

  it("starts a save from the version its text comes from, not from the one the page shows", () => {
    const keeper = open();
    keeper.open(saved);
    expect(keeper.base).toBe(versionOf(saved, false));

    // Someone else saved: what is typed still starts from the version before.
    keeper.refreshed(later, false, typed);
    expect(keeper.base).toBe(versionOf(saved, false));

    // A draft taken up starts from its own version.
    keeper.keep(typed);
    const next = open(later);
    next.open(later);
    expect(next.base).toBe(versionOf(later, false));
    next.restore();
    expect(next.base).toBe(versionOf(saved, false));
  });

  it("starts the next save from what it saved, even when the page already shows a later version", () => {
    const keeper = open();
    keeper.open(saved);
    const more = { ...typed, body: "One, two and three" };
    keeper.answered(typed, versionOf(typed, false), more);
    expect(keeper.base).toBe(versionOf(typed, false));

    // Another member saved between the save and the page that follows it.
    expect(keeper.refreshed(later, false, more)).toBe(false);
    expect(keeper.base).toBe(versionOf(typed, false));
  });

  it("has nothing unsaved once published, when the form stops sending the address", () => {
    const keeper = open();
    keeper.open(saved);
    const published = { ...typed, slug: null };
    keeper.answered(typed, versionOf(published, true), published);

    expect(keeper.refreshed(published, true, published)).toBe(false);
    expect(keeper.isDirty(published)).toBe(false);
  });

  it("takes the version of another member and keeps what was typed as a draft", () => {
    const keeper = open();
    keeper.open(saved);
    keeper.keep(typed);
    keeper.refreshed(later, false, typed);
    clock = 2_000;
    keeper.takeSaved(later, false, typed);

    expect(keeper.base).toBe(versionOf(later, false));
    expect(keeper.isDirty(later)).toBe(false);
    expect(keeper.offer).toEqual({ savedAt: 2_000, outdated: true });

    // Still there after a reload, and a save of it says that it starts from the older version.
    const next = open(later);
    next.open(later);
    expect(next.restore()).toEqual(typed);
    expect(next.base).toBe(versionOf(saved, false));
  });

  it("keeps the draft it was already offering when it takes another version", () => {
    open().keep(typed);
    const keeper = open();
    keeper.open(saved);
    clock = 2_000;
    const other = { ...saved, body: "x" };
    keeper.takeSaved(later, false, other);

    expect(keeper.restore()).toEqual(other);
    const next = open(later);
    next.open(later);
    next.discard(later);
    expect(next.restore()).toEqual(typed);
  });

  it("shows a version saved by someone else when nothing is typed, and never over what is", () => {
    const clean = open();
    clean.open(saved);
    expect(clean.refreshed(later, false, saved)).toBe(true);
    expect(clean.isDirty(later)).toBe(false);

    const dirty = open();
    dirty.open(saved);
    expect(dirty.refreshed(later, false, typed)).toBe(false);
    dirty.keep(typed);
    const next = open(later);
    next.open(later);
    expect(next.offer?.outdated).toBe(true);
  });

  it("erases the draft of a save that leads to another page, and shows what the server holds at the next visit", () => {
    const keeper = open();
    keeper.open(saved);
    keeper.keep(typed);
    keeper.savedAndLeft(typed, false);
    // The page closes: what it still shows is saved.
    keeper.keep(typed);
    expect(storage.length).toBe(0);

    // Shown again later: another member saved it meanwhile, even back to the version this form first had.
    expect(keeper.refreshed(typed, false, typed)).toBe(false);
    expect(keeper.refreshed(later, false, typed)).toBe(true);
    keeper.savedAndLeft(typed, false);
    expect(keeper.refreshed(later, false, typed)).toBe(true);
  });

  it("keeps what was typed while a save that leads to another page was on its way", () => {
    const keeper = open();
    keeper.open(saved);
    const more = { ...typed, body: "One, two and three" };
    keeper.savedAndLeft(typed, false);
    // The page closes.
    keeper.keep(more);

    const next = open(typed);
    next.open(typed);
    expect(next.offer?.outdated).toBe(false);
    expect(next.restore()).toEqual(more);
  });

  it("keeps the boxes of a form, ticked or not", () => {
    const sheet = { summary: "", evidence: false, freshness: true };
    const openSheet = () => new DraftKeeper<typeof sheet>(() => storage, KEY, sheet, false, () => clock);
    const keeper = openSheet();
    keeper.open(sheet);
    expect(keeper.isDirty({ ...sheet, evidence: true })).toBe(true);
    keeper.keep({ ...sheet, evidence: true, freshness: false });

    const next = openSheet();
    next.open(sheet);
    expect(next.restore()).toEqual({ summary: "", evidence: true, freshness: false });

    storage.setItem(KEY, JSON.stringify({ base: "a", savedAt: 1, values: { ...sheet, evidence: "yes" } }));
    const unreadable = openSheet();
    unreadable.open(sheet);
    expect(unreadable.offer).toBeNull();
  });

  it("never fails when the storage is full, and says the draft is not kept", () => {
    storage.full = true;
    const keeper = open();
    keeper.open(saved);

    expect(keeper.keep(typed)).toBe(false);
    expect(keeper.keep(typed)).toBe(false);
    storage.full = false;
    expect(keeper.keep(typed)).toBe(true);
  });

  it("never fails when the storage is forbidden", () => {
    const keeper = new DraftKeeper<Values>(
      () => {
        throw new DOMException("denied", "SecurityError");
      },
      KEY,
      saved,
      false,
      () => clock,
    );

    expect(keeper.open(saved)).toEqual({ startAgain: false });
    expect(keeper.keep(typed)).toBe(false);
    expect(keeper.offer).toBeNull();
    keeper.answered(typed, versionOf(typed, false), typed);
    expect(keeper.isDirty(typed)).toBe(false);
  });

  it.each([
    ["not JSON", "{"],
    ["null", "null"],
    ["a list", "[]"],
    ["no values", '{"base":"a","savedAt":1}'],
    ["a field of the wrong type", JSON.stringify({ base: "a", savedAt: 1, values: { ...typed, body: 3 } })],
    ["items that are not text", JSON.stringify({ base: "a", savedAt: 1, values: { ...typed, items: [3] } })],
    ["no date", JSON.stringify({ base: "a", savedAt: "x", values: typed })],
    ["a date out of range", JSON.stringify({ base: "a", savedAt: 1e300, values: typed })],
  ])("ignores an unreadable draft: %s", (_name, content) => {
    storage.setItem(KEY, content);
    const keeper = open();

    expect(keeper.open(saved)).toEqual({ startAgain: false });
    expect(keeper.offer).toBeNull();
  });
});

describe("clearDrafts", () => {
  it("erases every draft of the member, and nothing else", () => {
    storage.setItem(draftKey("ada", "article", 4), "a");
    storage.setItem(draftKey("ada", "digest", 9), "b");
    storage.setItem(draftKey("ada", "new-article", "salesforce"), "c");
    storage.setItem(draftKey("bob", "article", 4), "d");
    storage.setItem("vigie.shortcuts", "off");
    clearDrafts(storage, "ada");

    expect([...storage.entries.keys()]).toEqual([draftKey("bob", "article", 4), "vigie.shortcuts"]);
  });
});

describe("signing out", () => {
  it("erases the drafts of the member who signed out, on the page that follows", () => {
    const session = new FakeStorage();
    storage.setItem(KEY, "a");
    markSignOut(session, "ada", 1_000);
    expect(storage.length).toBe(1);

    forgetSignedOutDrafts(session, storage, 3_000);
    expect(storage.length).toBe(0);
    expect(session.length).toBe(0);
  });

  it("keeps them when the session only expired, or when the sign-out was long ago and failed", () => {
    const session = new FakeStorage();
    storage.setItem(KEY, "a");
    forgetSignedOutDrafts(session, storage, 3_000);
    expect(storage.length).toBe(1);

    markSignOut(session, "ada", 1_000);
    forgetSignedOutDrafts(session, storage, 1_000 + 61_000);
    expect(storage.length).toBe(1);
  });
});

describe("dropNewArticleDraft", () => {
  it("erases the draft of a new article once that article exists", () => {
    const key = draftKey("ada", "new-article", "salesforce");
    new DraftKeeper(() => storage, key, { title: "", lang: "fr" }, false, () => clock).keep({ title: "Agents ", lang: "fr" });
    storage.setItem(draftKey("ada", "new-article", "design-web"), "{");

    dropNewArticleDraft(storage, "ada", "Another article");
    expect(storage.getItem(key)).not.toBeNull();
    dropNewArticleDraft(storage, "ada", "Agents");
    expect(storage.getItem(key)).toBeNull();
  });
});
