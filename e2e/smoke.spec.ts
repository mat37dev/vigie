import { expect, type Page, test } from "@playwright/test";
import fr from "../messages/fr.json";
import { FEED_ITEMS, USER_EMAIL, USER_PASSWORD } from "./constants";

const [first, second, third] = FEED_ITEMS.map((item) => item.title);

// One signed-in browser page for the whole file: the steps build on one another.
test.describe.configure({ mode: "serial" });

let page: Page;

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
});

test.afterAll(async () => {
  await page.close();
});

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

test("the right password lands on the inbox, which lists the fixture items", async () => {
  await fillLogin(USER_PASSWORD);

  await expect(page).toHaveURL(/\/fr\/app\/inbox$/);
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

test("discarding an item removes it, and the undo bar brings it back", async () => {
  await page.getByRole("button", { name: fr.Inbox.discardItem.replace("{title}", first) }).click();

  await expect(page.getByRole("link", { name: first, exact: true })).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: fr.Inbox.discarded.replace("{title}", first) })).toBeVisible();
  await expect(page.getByRole("link", { name: second, exact: true })).toBeVisible();

  await page.getByRole("button", { name: fr.Inbox.undo }).click();

  await expect(page.getByRole("link", { name: first, exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: fr.Inbox.undo })).toHaveCount(0);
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
  await expect(row.getByRole("cell", { name: String(FEED_ITEMS.length), exact: true })).toBeVisible();
});

test("signing out returns to a public page, and the inbox needs a sign-in again", async () => {
  await page.getByRole("button", { name: fr.App.signOut }).click();

  await expect(page).toHaveURL(/\/fr\/login$/);
  await page.goto("/fr/app/inbox");
  await expect(page).toHaveURL(/\/fr\/login$/);
});
