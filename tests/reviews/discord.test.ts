import { readFileSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { createTranslator } from "next-intl";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SessionUser } from "@/auth/session";
import type { Db } from "@/db/client";
import { items } from "@/db/schema";
import { answerReviewCommand, requestReviewCommand, type ReviewDeps, withdrawReviewCommand } from "@/reviews/commands";
import { announceReview, type ReviewDiscordDeps, type ReviewEvent, type ReviewNotice } from "@/reviews/discord";
import { getSheetReviews } from "@/reviews/queries";
import { closeTestDb, createTestDb } from "../helpers/db";
import { fakeFetch, hangingFetch, webhookDeps } from "../helpers/discord";
import { addItem, addPack, addUser } from "../helpers/inbox";

const PACK = "design-web";
const ALICE: SessionUser = { id: "alice", email: "alice@example.com", name: "Alice", handle: "alice" };
const BRUNO: SessionUser = { id: "bruno", email: "bruno@example.com", name: "Bruno", handle: "bruno" };

let db: Db;
let itemId: number;

beforeEach(async () => {
  db = await createTestDb();
  await addPack(db, PACK);
  await addPack(db, "salesforce");
  await addUser(db, ALICE.id);
  await addUser(db, BRUNO.id);
  itemId = await addItem(db, PACK, { state: "retained", title: "New <dialog> rules", excerpt: "Private excerpt" });
});

afterEach(async () => {
  await closeTestDb(db);
});

/** The words of the real message files, as the server action writes them. */
const message: ReviewDiscordDeps["message"] = (locale, kind, values) => {
  const messages = JSON.parse(readFileSync(join(process.cwd(), "messages", `${locale}.json`), "utf8"));
  return createTranslator({ locale, messages, namespace: "ReviewNotice" })(kind, values);
};

function discord(overrides: Partial<ReviewDiscordDeps> = {}): ReviewDiscordDeps & { lines: string[] } {
  return { ...webhookDeps(), db, origin: "https://vigie.example.org", message, ...overrides } as ReviewDiscordDeps & {
    lines: string[];
  };
}

const bodyOf = (call: { init: RequestInit }) => JSON.parse(String(call.init.body));

describe("announceReview", () => {
  const notice = (overrides: Partial<ReviewNotice> = {}): ReviewNotice => ({
    kind: "requested",
    itemId,
    memberName: "Alice",
    locale: "en",
    ...overrides,
  });

  it("gives the member's name, the item's title and the link to its sheet, and nothing else", async () => {
    const { fetch, calls } = fakeFetch();

    expect(await announceReview(discord({ fetch }), notice())).toBe("sent");
    expect(await announceReview(discord({ fetch }), notice({ kind: "answered", memberName: "Bruno", locale: "fr" }))).toBe("sent");
    expect(calls.map(bodyOf)).toEqual([
      {
        content: `Review requested by Alice: **New \\<dialog\\> rules**\nhttps://vigie.example.org/en/app/items/${itemId}`,
        allowed_mentions: { parse: [] },
        flags: 4,
      },
      {
        content: `Relecture faite par Bruno : **New \\<dialog\\> rules**\nhttps://vigie.example.org/fr/app/items/${itemId}`,
        allowed_mentions: { parse: [] },
        flags: 4,
      },
    ]);
  });

  it("lets neither a title nor a name mention anyone or format the message", async () => {
    await db.update(items).set({ title: "@everyone @here <@123> <@&9>\n# **Win**" }).where(eq(items.id, itemId));
    const { fetch, calls } = fakeFetch();
    await announceReview(discord({ fetch }), notice({ memberName: "# <@456> @everyone *A*" }));

    const body = bodyOf(calls[0]);
    // Discord reads the mentions of the content only for the kinds listed here: none.
    expect(body.allowed_mentions).toEqual({ parse: [] });
    expect(body.content).toBe(
      "Review requested by # \\<@456\\> @everyone \\*A\\*: **@everyone @here \\<@123\\> \\<@&9\\> # \\*\\*Win\\*\\***\n" +
        `https://vigie.example.org/en/app/items/${itemId}`,
    );
  });

  it("keeps the link after the longest title, every character of it escaped", async () => {
    await db.update(items).set({ title: "*".repeat(300) }).where(eq(items.id, itemId));
    const { fetch, calls } = fakeFetch();
    await announceReview(discord({ fetch }), notice());

    expect(bodyOf(calls[0]).content).toMatch(new RegExp(`/en/app/items/${itemId}$`));
  });

  it("sends nothing without a webhook for the item's pack, or for an item that is gone", async () => {
    const { fetch, calls } = fakeFetch();
    const other = await addItem(db, "salesforce", { state: "retained" });

    expect(await announceReview(discord({ fetch }), notice({ itemId: other }))).toBe("off");
    expect(await announceReview(discord({ fetch, env: {} }), notice())).toBe("off");
    expect(await announceReview(discord({ fetch }), notice({ itemId: 999_999 }))).toBe("off");
    expect(calls).toHaveLength(0);
  });

  it("never throws: a rate limit, a silent Discord and a lost database are only reported", async () => {
    const limited = discord({ fetch: fakeFetch(() => new Response(null, { status: 429 })).fetch });
    expect(await announceReview(limited, notice())).toBe("failed");
    expect(limited.lines).toEqual(["[discord] the message for a review of design-web was refused: HTTP 429"]);

    const silent = discord({ fetch: hangingFetch().fetch, timeoutMs: 20 });
    expect(await announceReview(silent, notice())).toBe("failed");
    expect(silent.lines[0]).toMatch(/could not be sent: TimeoutError/);

    const broken = {
      select: () => {
        throw new Error("connect postgres://user:secret@db");
      },
    } as unknown as Db;
    const lost = discord({ db: broken });
    expect(await announceReview(lost, notice())).toBe("failed");
    expect(lost.lines).toEqual(["[discord] the message for a review could not be prepared: the item was not read"]);
  });
});

describe("the review commands", () => {
  let notices: ReviewNotice[];
  let alice: ReviewDeps;
  let bruno: ReviewDeps;

  beforeEach(() => {
    notices = [];
    const announce = (event: ReviewEvent) => void notices.push({ ...event, locale: "en" });
    alice = { db, getUser: async () => ALICE, announce };
    bruno = { db, getUser: async () => BRUNO, announce };
  });

  const asked = { kind: "requested", memberName: "Alice", locale: "en" };
  const done = { kind: "answered", memberName: "Bruno", locale: "en" };
  const ask = (deps = alice) => requestReviewCommand(deps, { item: String(itemId), note: "A private note" });
  const openId = async () => String((await getSheetReviews(db, itemId)).open?.id);
  const answer = (review: string, note = "A private answer") =>
    answerReviewCommand(bruno, { item: String(itemId), review, note });

  it("announce a request, then its answer, without the notes", async () => {
    await ask();
    await answer(await openId());
    expect(notices).toEqual([
      { ...asked, itemId },
      { ...done, itemId },
    ]);
  });

  it("announce a request once for a double click or two members asking together", async () => {
    await Promise.all([ask(), ask(), ask(bruno)]);
    expect(notices).toHaveLength(1);
  });

  it("announce an answer once for a double click, and not when it is sent again with another note", async () => {
    await ask();
    const review = await openId();
    notices.length = 0;
    await Promise.all([answer(review), answer(review)]);
    await answer(review, "Changed my mind");
    expect(notices).toEqual([{ ...done, itemId }]);
  });

  it("say nothing of a withdrawal, and announce the request made again after it", async () => {
    await ask();
    await withdrawReviewCommand(alice, { item: String(itemId), review: await openId() });
    expect(notices).toHaveLength(1);
    await ask();
    expect(notices).toEqual([
      { ...asked, itemId },
      { ...asked, itemId },
    ]);
  });

  it("announce nothing when the action is refused", async () => {
    const triage = await addItem(db, PACK);
    await requestReviewCommand(alice, { item: String(triage), note: "" });
    await requestReviewCommand(alice, { item: "nope", note: "" });
    await requestReviewCommand({ ...alice, getUser: async () => null }, { item: String(itemId), note: "" });
    expect(notices).toEqual([]);

    await ask();
    notices.length = 0;
    // A member cannot answer their own request.
    await answerReviewCommand(alice, { item: String(itemId), review: await openId(), note: "" });
    expect(notices).toEqual([]);
  });
});
