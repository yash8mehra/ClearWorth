import { expect, type Page, test } from "@playwright/test";

import { newEmail, PASSWORD } from "./helpers";

/** These need a copy that sends email to the sample mail service. See the README. */
const INBOX = "http://localhost:8091";
const NEW_PASSWORD = "a whole new password";

type Message = { subject: string; text: string };

/** Waits for the worker to send a message with this subject, and returns its text. */
async function received(page: Page, email: string, subject: string): Promise<string> {
  let found: Message | undefined;
  await expect
    .poll(async () => {
      const response = await page.request.get(`${INBOX}/?to=${encodeURIComponent(email)}`);
      found = ((await response.json()) as Message[]).find((item) => item.subject === subject);
      return found?.subject;
    })
    .toBe(subject);
  return found!.text;
}

const linkIn = (text: string) => /^http\S+#\S+$/m.exec(text)![0];

async function fillSignUp(page: Page, email: string, password = PASSWORD) {
  await page.goto("/signup");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
}

async function logIn(page: Page, email: string, password: string) {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
}

async function signUpByEmail(page: Page): Promise<string> {
  const email = newEmail();
  await fillSignUp(page, email);
  await page.goto(linkIn(await received(page, email, "Finish creating your ClearWorth account")));
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText("Your email is confirmed. Now log in.")).toBeVisible();
  return email;
}

test("a sign-up is finished from the email", async ({ page }) => {
  const problems: string[] = [];
  page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
  const email = await signUpByEmail(page);
  await expect(page).toHaveURL("/login");
  await logIn(page, email, PASSWORD);
  await page.getByRole("contentinfo").getByRole("link", { name: "Account" }).click();
  await expect(page.getByText("This email is verified.")).toBeVisible();
  expect(problems).toEqual([]);
});

test("signing up with a taken email looks the same, and only the owner is told", async ({
  page,
}) => {
  const email = await signUpByEmail(page);
  await fillSignUp(page, email, NEW_PASSWORD);
  const text = await received(page, email, "You already have a ClearWorth account");
  expect(text).toContain("http://localhost:8090/forgot");
  await page.goto("/login");
  await logIn(page, email, NEW_PASSWORD);
  await expect(page.getByRole("alert")).toContainText("That email and password don't match.");
});

test("a forgotten password is replaced from the email, once", async ({ page }) => {
  const email = await signUpByEmail(page);
  await page.getByRole("link", { name: "Forgot your password?" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Email me a link" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();

  const link = linkIn(await received(page, email, "Choose a new ClearWorth password"));
  await page.goto(link);
  await page.getByLabel("New password").fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page).toHaveURL("/login");
  await logIn(page, email, NEW_PASSWORD);
  await expect(page.getByText(email)).toBeVisible();

  await page.goto("/privacy");
  await page.goto(link);
  await page.getByLabel("New password").fill(PASSWORD);
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page.getByRole("alert")).toContainText("already used");
});
