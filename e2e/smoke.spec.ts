import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import en from "../messages/en.json";
import fr from "../messages/fr.json";
import { FEED_ITEMS, USER_EMAIL, USER_PASSWORD } from "./constants";

const [first, second, third] = FEED_ITEMS.map((item) => item.title);

// One signed-in browser page for the whole file: the steps build on one another.
test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;

test.beforeAll(async ({ browser }) => {
  context = await browser.newContext();
  page = await context.newPage();
});

test.afterAll(async () => {
  await context.close();
});

/** The row of an inbox item, found by its title. */
function rowOf(title: string) {
  return page.locator("[data-item-row]").filter({ has: page.getByRole("link", { name: title, exact: true }) });
}

const discardItem = (title: string) => fr.Inbox.discardItem.replace("{title}", title);
const discarded = (title: string) => fr.Inbox.discarded.replace("{title}", title);

async function fillLogin(password: string): Promise<void> {
  await page.getByLabel(fr.Login.email).fill(USER_EMAIL);
  await page.getByLabel(fr.Login.password).fill(password);
  await page.getByRole("button", { name: fr.Login.submit }).click();
}

test("an anonymous visit to the inbox goes to the login page of the same locale", async () => {
  await page.goto("/en/app/inbox");
  await expect(page).toHaveURL(/\/en\/login$/);

  await page.goto("/fr/app/inbox");
  await expect(page).toHaveURL(/\/fr\/login$/);
  await expect(page.getByRole("heading", { name: fr.Login.title })).toBeVisible();
});

test("a wrong password shows the generic error and stays on the login page", async () => {
  await fillLogin("not-the-right-password");

  // Next.js keeps its own route announcer, also an alert, on every page.
  await expect(page.getByRole("alert").filter({ hasText: fr.Login.error })).toBeVisible();
  await expect(page).toHaveURL(/\/fr\/login\?error=1$/);
});

test("the right password lands on the tasks of the day, whose sorting task opens the inbox", async () => {
  await fillLogin(USER_PASSWORD);

  await expect(page).toHaveURL(/\/fr\/app\/today$/);
  // The fixture user owns the fixture source: the task counts the three new items of its pack.
  const sort = page.locator('[data-task="sort"]');
  await expect(sort.getByRole("heading", { level: 3 })).toContainText(String(FEED_ITEMS.length));
  await sort.getByRole("link", { name: fr.Today.tasks.sort.action }).click();

  await expect(page).toHaveURL(/\/fr\/app\/inbox\?pack=smoke$/);
  await expect(page.getByRole("heading", { name: fr.Inbox.title, level: 1 })).toBeVisible();
  for (const title of [first, second, third]) {
    await expect(page.getByRole("link", { name: title, exact: true })).toBeVisible();
  }
});

test("the session cookie is HttpOnly and SameSite=Lax, and not Secure over plain HTTP", async () => {
  const cookies = await page.context().cookies();
  const session = cookies.find((cookie) => cookie.name.endsWith("session_token"));

  expect(session, "a session cookie").toBeDefined();
  expect(session).toMatchObject({ httpOnly: true, sameSite: "Lax", secure: false });
});

test("discarding an item removes it, and the undo bar brings it back, the focus following", async () => {
  await page.getByRole("button", { name: discardItem(first) }).click();

  await expect(page.getByRole("link", { name: first, exact: true })).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: discarded(first) })).toBeVisible();
  // The bar asks why, which one key answers.
  const reason = page.getByRole("button", { name: fr.DiscardReasons.redundant });
  await expect(reason).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("2");
  await expect(reason).toHaveAttribute("aria-pressed", "true");
  // The focus goes to the item that took the discarded one's place, not to the top of the page.
  await expect(rowOf(second)).toBeFocused();

  await page.getByRole("button", { name: fr.Inbox.undo }).click();

  await expect(page.getByRole("link", { name: first, exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: fr.Inbox.undo })).toHaveCount(0);
  await expect(rowOf(first)).toBeFocused();
});

test("the undo bar can be closed, and stays closed once the page is reloaded", async () => {
  await page.getByRole("button", { name: discardItem(first) }).click();
  await expect(page.getByRole("status").filter({ hasText: discarded(first) })).toBeVisible();

  await page.getByRole("button", { name: fr.Inbox.closeUndo }).click();

  await expect(page.getByRole("button", { name: fr.Inbox.undo })).toHaveCount(0);
  await page.reload();
  await expect(rowOf(second)).toBeVisible();
  await expect(page.getByRole("button", { name: fr.Inbox.undo })).toHaveCount(0);
});

test("an undo that finds nothing left to undo says so", async () => {
  await page.getByRole("button", { name: discardItem(second) }).click();
  await expect(page.getByRole("status").filter({ hasText: discarded(second) })).toBeVisible();

  // Another tab puts the item back first.
  const other = await context.newPage();
  await other.goto("/fr/app/inbox");
  await other.getByRole("button", { name: fr.Inbox.undo }).click();
  await expect(other.getByRole("link", { name: second, exact: true })).toBeVisible();
  await other.close();

  await page.getByRole("button", { name: fr.Inbox.undo }).click();

  const notice = page.getByRole("status").filter({ hasText: fr.Inbox.undoStale });
  await expect(notice).toBeVisible();
  await expect(page.getByRole("button", { name: fr.Inbox.closeUndo })).toBeFocused();
  await page.getByRole("button", { name: fr.Inbox.closeUndo }).click();
  await expect(notice).toHaveCount(0);
  await expect(page.getByRole("link", { name: second, exact: true })).toBeVisible();
});

test("a selection made with a box and the keyboard is discarded at once, and one undo brings it back", async () => {
  const selected = (count: number) =>
    page.getByRole("status").filter({ hasText: count === 1 ? /^1 info sélectionnée$/ : new RegExp(`^${count} infos sélectionnées$`) });
  await page.getByRole("checkbox", { name: fr.Inbox.selectItem.replace("{title}", second) }).check();
  await expect(selected(1)).toBeVisible();
  // From the box, Shift and j selects the next item too.
  await page.keyboard.press("Shift+J");
  await expect(selected(2)).toBeVisible();
  await expect(rowOf(third)).toBeFocused();

  await page.keyboard.press("Shift+X");

  // Nothing is left in the list: the focus goes to the undo button.
  await expect(page.getByRole("status").filter({ hasText: "2 infos écartées" })).toBeVisible();
  await expect(rowOf(second)).toHaveCount(0);
  await expect(rowOf(third)).toHaveCount(0);
  await expect(page.getByRole("button", { name: fr.Inbox.undo })).toBeFocused();

  await page.keyboard.press("Enter");

  await expect(rowOf(second)).toBeFocused();
  await expect(rowOf(third)).toBeVisible();
  await expect(rowOf(first)).toHaveCount(0);
});

test("discarding all from a source says how many first, and one undo brings them back", async () => {
  const ask = rowOf(third).getByRole("button", { name: fr.Inbox.discardSourceItem.replace("{source}", "Smoke feed") });
  const dialog = page.getByRole("dialog", { name: "Écarter 2 infos de « Smoke feed » ?" });
  await ask.click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: fr.Inbox.discardSourceCancel })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(ask).toBeFocused();
  await expect(rowOf(second)).toBeVisible();

  await ask.click();
  await dialog.getByRole("button", { name: "Écarter 2 infos" }).click();

  await expect(page.getByRole("status").filter({ hasText: "2 infos écartées" })).toBeVisible();
  await expect(rowOf(second)).toHaveCount(0);
  await expect(rowOf(third)).toHaveCount(0);

  await page.getByRole("button", { name: fr.Inbox.undo }).click();
  await expect(rowOf(second)).toBeVisible();
  await expect(rowOf(third)).toBeVisible();
  await expect(rowOf(first)).toHaveCount(0);
});

test("the sources page lists the fixture source as ok, with the last collection", async () => {
  await page
    .getByRole("navigation", { name: fr.App.navigation })
    .getByRole("link", { name: fr.Sources.title })
    .click();

  await expect(page).toHaveURL(/\/fr\/app\/sources$/);
  await expect(page.getByText(fr.Sources.lastCollection.split("{date}")[0].trim())).toBeVisible();
  const row = page.getByRole("row", { name: /Smoke feed/ });
  await expect(row).toBeVisible();
  await expect(row.getByRole("cell", { name: fr.Sources.statusOk, exact: true })).toBeVisible();
  // The items still to triage: the one discarded with its undo bar closed, above, stays discarded.
  await expect(row.getByRole("cell", { name: String(FEED_ITEMS.length - 1), exact: true })).toBeVisible();
  // The decision of the fixture cites an item that does not exist: visitors do not see it, members are told.
  const issues = page.locator('[data-evidence-issues="smoke"]');
  await expect(issues.getByText("/fr/items/999999")).toBeVisible();
  await expect(issues.getByText(fr.Sources.evidenceReasons.missing)).toBeVisible();
});

const localDrafts = () => page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("vigie.draft:")));

test("a sheet typed and not saved asks before leaving, is offered back, and Ctrl+S keeps the item", async () => {
  await page.goto("/fr/app/inbox?pack=smoke");
  await rowOf(second).getByRole("link", { name: fr.Inbox.keepItem.replace("{title}", second) }).click();
  await expect(page).toHaveURL(/\/fr\/app\/items\/\d+/);
  const address = page.url();
  const summary = page.getByRole("textbox", { name: fr.Sheet.summary, exact: true });
  await summary.fill("A summary");
  await page.getByRole("checkbox", { name: fr.Sheet.criteria.evidence.label }).check();

  page.once("dialog", (dialog) => dialog.dismiss());
  await page.getByRole("link", { name: fr.Sheet.cancel, exact: true }).click();
  await expect(page).toHaveURL(address);
  await expect(summary).toHaveValue("A summary");

  page.once("dialog", (dialog) => dialog.accept());
  await page.reload();
  await expect(summary).toHaveValue("");
  await page.getByRole("button", { name: fr.Drafts.restore }).click();
  await expect(summary).toHaveValue("A summary");
  await expect(page.getByRole("checkbox", { name: fr.Sheet.criteria.evidence.label })).toBeChecked();

  // Refused: what is typed stays, and so does its draft.
  await summary.press("Control+s");
  await expect(page.getByRole("alert").filter({ hasText: fr.Sheet.errors.impactNote.required })).toBeFocused();
  await expect(summary).toHaveValue("A summary");
  expect(await localDrafts()).toHaveLength(1);

  await page.getByRole("radio", { name: fr.Sheet.impacts.high }).check();
  await page.getByLabel(fr.Sheet.impactNote).fill("It matters");
  await page.getByRole("radiogroup", { name: fr.Sheet.axis }).getByRole("radio").first().check();
  await summary.press("Control+s");

  await expect(page).toHaveURL(/\/fr\/app\/inbox\?pack=smoke$/);
  await expect(rowOf(second)).toHaveCount(0);
  expect(await localDrafts()).toEqual([]);
});

test("an article typed and not saved asks before leaving, and is offered back", async () => {
  await page.goto("/fr/app/articles?pack=smoke");
  await page.getByLabel(fr.Articles.newTitleLabel).fill("Smoke article");
  await page.getByRole("button", { name: fr.Articles.create }).click();
  await expect(page).toHaveURL(/\/fr\/app\/articles\/\d+$/);
  const address = page.url();
  const body = page.getByRole("textbox", { name: fr.ArticleForm.body, exact: true });
  await body.fill("First words");

  // Refused: the page and the text stay.
  page.once("dialog", (dialog) => dialog.dismiss());
  await page.getByRole("link", { name: fr.App.digests, exact: true }).click();
  await expect(page).toHaveURL(address);
  await expect(body).toHaveValue("First words");

  // The tab is closed on it, then the article opened again: the draft is offered, not applied.
  page.once("dialog", (dialog) => dialog.accept());
  await page.reload();
  await expect(page.getByRole("button", { name: fr.Drafts.restore })).toBeVisible();
  await expect(body).toHaveValue("");
  await page.getByRole("button", { name: fr.Drafts.restore }).click();
  await expect(body).toHaveValue("First words");

  await body.press("Control+s");
  await expect(page.getByRole("status").filter({ hasText: fr.ArticleForm.saved })).toBeVisible();
  await expect(body).toBeFocused();
  // Saved, not published, and nothing is left to lose.
  await expect(page.getByRole("button", { name: fr.ArticleForm.publish, exact: true })).toBeVisible();
  expect(await localDrafts()).toEqual([]);

  // Left unsaved for the sign-out below.
  await body.fill("Second words");
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("link", { name: fr.App.digests, exact: true }).click();
  await expect(page).toHaveURL(/\/fr\/app\/digests$/);
  expect(await localDrafts()).toHaveLength(1);
});

test("signing out returns to a public page, and the inbox needs a sign-in again", async () => {
  await page.getByRole("button", { name: fr.App.signOut }).click();

  await expect(page).toHaveURL(/\/fr\/login$/);
  // The local drafts go with the session.
  await expect.poll(localDrafts).toEqual([]);
  await page.goto("/fr/app/inbox");
  await expect(page).toHaveURL(/\/fr\/login$/);
});

const NEW_PASSWORD = "smoke-test-new-password";

test("a member changes their password from the account page", async () => {
  await fillLogin(USER_PASSWORD);
  await expect(page).toHaveURL(/\/fr\/app\/today$/);
  await page.getByRole("link", { name: fr.App.account }).click();
  await expect(page.getByRole("heading", { name: fr.Account.title, level: 1 })).toBeVisible();

  await page.getByLabel(fr.Account.current).fill("not-the-right-password");
  await page.getByLabel(fr.Account.next, { exact: true }).fill(NEW_PASSWORD);
  await page.getByLabel(fr.Account.confirm).fill(NEW_PASSWORD);
  await page.getByRole("button", { name: fr.Account.submit }).click();
  await expect(page.getByRole("alert").filter({ hasText: fr.Account.result.wrongCurrent })).toBeFocused();

  await page.getByLabel(fr.Account.current).fill(USER_PASSWORD);
  await page.getByLabel(fr.Account.next, { exact: true }).fill(NEW_PASSWORD);
  await page.getByLabel(fr.Account.confirm).fill(NEW_PASSWORD);
  await page.getByRole("button", { name: fr.Account.submit }).click();
  await expect(page.getByRole("status").filter({ hasText: fr.Account.result.done })).toBeVisible();

  // This browser stays signed in, on the new session.
  await page.goto("/fr/app/inbox");
  await expect(page).toHaveURL(/\/fr\/app\/inbox$/);
});

test("after the change the old password is refused and the new one signs in", async () => {
  await page.getByRole("button", { name: fr.App.signOut }).click();
  await expect(page).toHaveURL(/\/fr\/login$/);

  await fillLogin(USER_PASSWORD);
  await expect(page).toHaveURL(/\/fr\/login\?error=1$/);
  await fillLogin(NEW_PASSWORD);
  await expect(page).toHaveURL(/\/fr\/app\/today$/);
});

test("a visitor reads a pack's news, with the official feed, then its selection and trends tabs", async () => {
  await page.goto("/fr/packs/smoke");
  const feed = page.locator("[data-showcase]");
  // The first item was discarded above; the third one is still new.
  await expect(feed.getByText(third)).toBeVisible();

  // The page navigated from stays in the DOM, hidden: only the visible tab bar counts.
  await page.locator('[data-tab="selection"]:visible').click();
  await expect(page).toHaveURL(/\/fr\/packs\/smoke\/selection$/);
  await expect(page.getByRole("heading", { level: 1, name: fr.PublicPack.selectionTitle })).toBeVisible();

  await page.locator('[data-tab="trends"]:visible').click();
  await expect(page).toHaveURL(/\/fr\/packs\/smoke\/trends$/);
  await expect(page.getByRole("heading", { level: 1, name: fr.PublicTrends.title })).toBeVisible();

  const periods = page.getByRole("navigation", { name: fr.PublicTrends.window });
  await expect(periods.locator('[aria-current="true"]')).toHaveText(fr.PublicTrends.windowDays.replace("{days}", "30"));
  await periods.getByRole("link", { name: fr.PublicTrends.windowDays.replace("{days}", "7") }).click();
  await expect(page).toHaveURL(/\/fr\/packs\/smoke\/trends\?window=7$/);
  await expect(periods.locator('[aria-current="true"]')).toHaveText(fr.PublicTrends.windowDays.replace("{days}", "7"));

  // The item kept above, with a high impact: its axis opens the selection of the week, where it is alone.
  await page.locator('[data-chart="impact"]:visible').getByRole("link", { name: /1 info gardée\. Impact : fort 1, moyen 0, faible 0/ }).click();
  await expect(page).toHaveURL(/\/fr\/packs\/smoke\/selection\?axis=[a-z-]+&period=7d$/);
  await expect(page.getByRole("link", { name: second, exact: true })).toBeVisible();
});

test("the share button of an item copies its canonical address, or shows it when the copy is refused", async () => {
  await page.goto("/fr/packs/smoke/selection");
  const path = await page.getByRole("link", { name: second, exact: true }).getAttribute("href");
  await page.goto(`${path}?utm_source=mail`);
  const canonical = await page.locator('link[rel="canonical"]').getAttribute("href");
  expect(canonical).toMatch(/^http.*\/fr\/items\/\d+$/);

  // A browser without a share sheet, whose clipboard answers, then refuses.
  await page.evaluate(() => {
    const copied: string[] = [];
    Object.assign(window, { copied });
    Object.defineProperty(navigator, "share", { configurable: true, value: undefined });
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (text: string) => (copied.length === 0 ? void copied.push(text) : Promise.reject(new Error("refused"))) },
    });
  });
  const share = page.getByRole("button", { name: fr.Share.share, exact: true });
  await share.click();
  await expect(page.getByRole("status").filter({ hasText: fr.Share.copied })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { copied: string[] }).copied)).toEqual([canonical]);

  await share.click();
  const field = page.getByRole("textbox", { name: fr.Share.refused });
  await expect(field).toBeFocused();
  await expect(field).toHaveValue(canonical!);
  await expect(page.getByText(fr.Share.copied)).toHaveCount(0);

  // Next.js keeps the page it leaves, with its state: what the click gave is not for the next visit.
  await page.locator("[data-pack]:visible").click();
  await expect(page).toHaveURL(/\/fr\/packs\/smoke$/);
  await page.goBack();
  await expect(share).toBeVisible();
  await expect(field).toHaveCount(0);
});

test("the decision tab leads from the question to a draft decision, without the evidence that is not public", async () => {
  await page.goto("/fr/packs/smoke/method");
  await expect(page.locator("[data-pack-question]")).toHaveText("La fumée monte-t-elle ?");
  await page.locator('[data-tab="decision"]:visible').click();
  await expect(page).toHaveURL(/\/fr\/packs\/smoke\/decision$/);
  await expect(page.getByRole("heading", { level: 1, name: fr.PublicDecision.title })).toBeVisible();

  await expect(page.locator('[data-step="decision-question"]').getByText("La fumée monte-t-elle ?")).toBeVisible();
  await expect(page.locator('[data-step="decision-evidence"]').getByText(fr.PublicDecision.noEvidence)).toBeVisible();
  await expect(page.locator("[data-evidence]")).toHaveCount(0);
  const decision = page.locator('[data-decision="draft"]');
  await expect(decision.getByText("Oui, la fumée monte.")).toBeVisible();
  await expect(decision.getByText(fr.PublicDecision.status.draft, { exact: true })).toBeVisible();
});

test("an old pack address with selection filters goes to the selection tab", async () => {
  await page.goto("/fr/packs/smoke?tag=x");
  await expect(page).toHaveURL(/\/fr\/packs\/smoke\/selection\?tag=x$/);
});

test("the home page shows the card of each pack with its official feed", async () => {
  await page.goto("/fr");
  const card = page.locator('[data-pack="smoke"]');
  await expect(card.locator("[data-home-feed]").getByText(third)).toBeVisible();
  await expect(page.locator("[data-site-totals]")).toBeVisible();
});

test("the method link of the header leads to the six steps of the watch cycle", async () => {
  await page.goto("/fr");
  await page.getByRole("navigation", { name: fr.Public.navigation }).getByRole("link", { name: fr.Public.method }).click();
  await expect(page).toHaveURL(/\/fr\/method$/);
  await expect(page.getByRole("heading", { level: 1, name: fr.Method.title })).toBeVisible();
  await expect(page.locator("[data-cycle] ol > li")).toHaveCount(6);
});

test("the sitemap, the robots rules and the icons are served as files, not sent to a locale", async ({ request, baseURL }) => {
  const read = async (path: string, type: string) => {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(200);
    expect(response.headers()["content-type"], path).toContain(type);
    return response;
  };

  const sitemap = await (await read("/sitemap.xml", "application/xml")).text();
  expect(sitemap).toContain(`<loc>${baseURL}/fr/packs/smoke</loc>`);
  expect(sitemap).toContain(`<loc>${baseURL}/en/packs/smoke</loc>`);
  expect(await (await read("/robots.txt", "text/plain")).text()).toContain(`Sitemap: ${baseURL}/sitemap.xml`);

  await page.goto("/fr");
  const icon = await page.locator('link[rel="icon"]').getAttribute("href");
  const appleIcon = await page.locator('link[rel="apple-touch-icon"]').getAttribute("href");
  await read(String(icon), "image/svg+xml");
  await read(String(appleIcon), "image/png");
});

test("the address of an unknown pack shows the not-found page in the language of the address, with ways back", async () => {
  for (const [locale, messages] of [["fr", fr], ["en", en]] as const) {
    await page.goto(`/${locale}/packs/nope`);

    await expect(page.getByRole("heading", { level: 1, name: messages.NotFound.title })).toBeVisible();
    await expect(page).toHaveTitle(messages.NotFound.metaTitle);
    await expect(page.locator('meta[name="robots"][content="noindex"]').first()).toBeAttached();
    await expect(page.getByRole("navigation", { name: messages.Public.navigation })).toBeVisible();
    const main = page.getByRole("main");
    await expect(main.getByRole("link", { name: messages.NotFound.home })).toHaveAttribute("href", `/${locale}`);
    await expect(main.locator(`a[href="/${locale}/packs/smoke"]`)).toBeVisible();
  }
});

test("an address no page answers gets a 404 whose page is translated before any script runs", async ({ request }) => {
  for (const [path, title] of [
    ["/fr/nope", fr.NotFound.title],
    ["/en/nope/deeper", en.NotFound.title],
    // Without a language: sent to the default one, or answered in it when it looks like a file.
    ["/nope", fr.NotFound.title],
    ["/nope.php", fr.NotFound.title],
    ["/nope/nope.xml", fr.NotFound.title],
  ] as const) {
    const response = await request.get(path);
    const html = await response.text();
    expect(response.status(), path).toBe(404);
    expect(html, path).toContain(`${title}</h1>`);
    expect(html, path).toContain('<meta name="robots" content="noindex"/>');
  }
});

test("an unknown address of the member area keeps the member's header, and leads back to the tasks of the day", async () => {
  for (const path of ["/fr/app/nope", "/fr/app/items/999999"]) {
    await page.goto(path);

    await expect(page.getByRole("heading", { level: 1, name: fr.NotFound.title })).toBeVisible();
    await expect(page.getByRole("button", { name: fr.App.signOut })).toBeVisible();
    await expect(page.getByRole("main").getByRole("link", { name: fr.NotFound.today })).toHaveAttribute("href", "/fr/app/today");
  }
});
