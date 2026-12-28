import { expect, test } from "@playwright/test";

import { newEmail, PASSWORD, region, signUp, signUpWithBank } from "./helpers";

test("a new visitor signs up, connects the bank and sees transactions", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Log in" }).click();
  await page.getByRole("link", { name: "Create an account" }).click();
  await page.getByLabel("Email").fill(newEmail());
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByRole("button", { name: "Connect the demo bank" }).click();
  await expect(region(page, "Balance").getByText(/in the bank/)).toBeVisible();
  await page.getByRole("link", { name: "Transactions" }).click();
  await expect(page.getByText("Lakeside Studio Payroll").first()).toBeVisible();
  await expect(page.getByText(/^Updated /)).toBeVisible();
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

test("logs in with the right password only, and logs out for good", async ({ page, context }) => {
  const email = await signUp(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL("/login");

  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("not my password");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("alert")).toHaveText("That email and password don't match.");
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByText(email)).toBeVisible();

  const [cookie] = await context.cookies();
  expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Lax" });
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL("/login");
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

test("a demo account opens with a bank, budgets and goals, and nobody else's", async ({
  page,
  browser,
}) => {
  await page.goto("/login");
  await page.getByRole("button", { name: "Try a demo account" }).click();
  await expect(page.getByText("Demo account")).toBeVisible();
  const summary = region(page, "Summary");
  await expect(summary.getByText("Spent", { exact: true })).toBeVisible();
  await expect(summary.getByText("1 of 2 reached.")).toBeVisible();

  page.on("dialog", (dialog) => dialog.accept());
  await page.getByRole("link", { name: "Goals", exact: true }).click();
  await page.getByRole("button", { name: "Delete Trip to Lisbon" }).click();
  await expect(region(page, "Trip to Lisbon")).toHaveCount(0);

  const other = await (await browser.newContext()).newPage();
  await other.goto("/login");
  await other.getByRole("button", { name: "Try a demo account" }).click();
  await other.getByRole("link", { name: "Goals", exact: true }).click();
  await expect(region(other, "Trip to Lisbon")).toBeVisible();
});

test("says so when the server can't be reached, and recovers", async ({ page }) => {
  await signUp(page);
  await page.route("**/api/auth/me", (route) => route.abort());
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("Can't reach ClearWorth");
  await page.unroute("**/api/auth/me");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("button", { name: "Connect the demo bank" })).toBeVisible();
});

test("deletes an account for good, after asking for the password", async ({ page }) => {
  const email = await signUpWithBank(page);
  page.on("dialog", (dialog) => dialog.accept());
  await page.goto("/");
  await page.getByRole("contentinfo").getByRole("link", { name: "Account" }).click();
  await page.getByLabel("Your password").fill("not my password");
  await page.getByRole("button", { name: "Delete account" }).click();
  await expect(page.getByRole("alert")).toContainText("Nothing was deleted.");
  await page.getByLabel("Your password").fill(PASSWORD);
  await page.getByRole("button", { name: "Delete account" }).click();
  await expect(page.getByText("Your account was deleted.")).toBeVisible();

  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("alert")).toHaveText("That email and password don't match.");
});
