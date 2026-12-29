import { expect, type Page, test } from "@playwright/test";

import { newEmail, PASSWORD, region, signUp, signUpWithBank, skipBankSignIn } from "./helpers";

test("a new visitor signs up, connects the bank and sees transactions", async ({ page }) => {
  await skipBankSignIn(page);
  await page.goto("/");
  await page.getByRole("link", { name: "Sign up" }).click();
  await page.getByLabel("Email").fill(newEmail());
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByRole("button", { name: "Connect a bank" }).click();
  await expect(region(page, "Balance").getByText(/in the bank/)).toBeVisible();
  await page.getByRole("link", { name: "Transactions" }).click();
  await expect(page.getByText("Lakeside Studio Payroll").first()).toBeVisible();
  await expect(page.getByText(/^Updated /)).toBeVisible();
});

test("signs in again on the same connection when the bank's sign-in expires", async ({ page }) => {
  await skipBankSignIn(page);
  await signUpWithBank(page);
  const posts: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST") posts.push(new URL(request.url()).pathname);
  });
  // The sample bank never signs anyone out, so its status says so until the next update.
  await page.route("**/api/connections", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    if (!posts.some((path) => path.endsWith("/sync"))) {
      body.connections[0].status = "needs_reconnect";
    }
    await route.fulfill({ response, json: body });
  });
  await page.goto("/transactions");
  await expect(page.getByText(/^Sign-in expired/)).toBeVisible();
  await page.getByRole("button", { name: "Sign in to Sample Bank again" }).click();
  await expect(page.getByText(/^Updated /)).toBeVisible();
  await expect(page.locator(".row").first()).toBeVisible();
  expect(posts.filter((path) => path === "/api/connections")).toEqual([]);
});

test("sign-up refuses a short password and an email that is taken", async ({ page, browser }) => {
  const email = await signUp(page);
  const other = await (await browser.newContext()).newPage();
  await other.goto("/signup");
  await other.getByLabel("Email").fill(email.toUpperCase());
  await other.getByLabel("Password").fill("short");
  await other.getByRole("button", { name: "Create account" }).click();
  // The browser stops this one before it is sent.
  await expect(other.getByLabel("Password")).toHaveJSProperty("validity.tooShort", true);
  await expect(other).toHaveURL("/signup");

  await other.getByLabel("Password").fill(PASSWORD);
  await other.getByRole("button", { name: "Create account" }).click();
  await expect(other.getByRole("alert")).toHaveText(
    "An account with this email already exists. Log in.",
  );
});

/** Logging out loads the site afresh, which would undo or cut off a next step that came too soon. */
async function logOut(page: Page) {
  const reloaded = page.waitForEvent("load");
  await page.getByRole("button", { name: "Log out" }).click();
  await reloaded;
  await expect(page).toHaveURL("/login");
}

test("logs in with the right password only, and logs out for good", async ({ page, context }) => {
  const email = await signUp(page);
  await page.goto("/");
  await logOut(page);

  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("not my password");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("alert")).toHaveText("That email and password don't match.");
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByText(email)).toBeVisible();

  const [cookie] = await context.cookies();
  expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Lax" });
  await logOut(page);
  // The old cookie is dead on the server too, not only gone from the browser.
  await context.addCookies([cookie!]);
  await page.goto("/goals");
  await expect(page).toHaveURL("/login");
});

test("goes back to the log in page when the login ends on the server", async ({ page, context }) => {
  await signUpWithBank(page);
  await page.goto("/goals");
  await expect(page.getByText("What are you saving for?")).toBeVisible();
  await context.clearCookies();
  await page.getByRole("link", { name: "Spending" }).click();
  await expect(page).toHaveURL("/login");
  await expect(page.getByRole("button", { name: "Log in" })).toBeVisible();
});

test("says so when the server can't be reached, and recovers", async ({ page }) => {
  await signUp(page);
  await page.route("**/api/auth/me", (route) => route.abort());
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("Can't reach ClearWorth");
  await page.unroute("**/api/auth/me");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("button", { name: "Connect a bank" })).toBeVisible();
});

test("changes the password, which logs out everywhere else", async ({ page, browser }) => {
  const email = await signUp(page);
  const other = await (await browser.newContext()).newPage();
  const login = (password: string) =>
    other.request.post("/api/auth/login", { data: { email, password } });
  expect((await login(PASSWORD)).status()).toBe(200);

  await page.goto("/account");
  await page.getByLabel("Current password").fill("not my password");
  await page.getByLabel("New password").fill("a whole new password");
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByRole("alert")).toContainText("Nothing was changed.");
  await page.getByLabel("Current password").fill(PASSWORD);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText("Your password was changed.")).toBeVisible();

  await page.reload();
  await expect(region(page, "Logged in as").getByText(email)).toBeVisible();
  await other.goto("/account");
  await expect(other).toHaveURL("/login");
  expect((await login(PASSWORD)).status()).toBe(401);
  expect((await login("a whole new password")).status()).toBe(200);
});

test("deletes an account for good, after asking for the password", async ({ page }) => {
  const email = await signUpWithBank(page);
  page.on("dialog", (dialog) => dialog.accept());
  await page.goto("/");
  await page.getByRole("contentinfo").getByRole("link", { name: "Account" }).click();
  await page.getByLabel("Your password", { exact: true }).fill("not my password");
  await page.getByRole("button", { name: "Delete account" }).click();
  await expect(page.getByRole("alert")).toContainText("Nothing was deleted.");
  await page.getByLabel("Your password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Delete account" }).click();
  await expect(page.getByText("Your account was deleted.")).toBeVisible();

  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("alert")).toHaveText("That email and password don't match.");
});
