import { randomUUID } from "node:crypto";

import { expect, type Locator, type Page } from "@playwright/test";

export const PASSWORD = "correct horse battery";

/** Every test gets its own account, so tests can run at the same time. */
export const newEmail = () => `e2e-${randomUUID()}@example.com`;

export async function signUp(page: Page): Promise<string> {
  const email = newEmail();
  const response = await page.request.post("/api/auth/signup", {
    data: { email, password: PASSWORD },
  });
  expect(response.status()).toBe(201);
  return email;
}

/** Waits until the worker has saved the sample bank's transactions. */
export async function synced(page: Page) {
  await expect
    .poll(
      async () => {
        const body = await (await page.request.get("/api/connections")).json();
        return body.connections.map((item: { status: string }) => item.status).join();
      },
      { timeout: 25_000 },
    )
    .toBe("ok");
}

/** Puts a stand-in in place of Plaid's sign-in window, for someone who picks a bank right away. */
export async function skipBankSignIn(page: Page) {
  await page.route("https://cdn.plaid.com/**", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `window.Plaid = {
        create({ onLoad, onSuccess }) {
          setTimeout(() => onLoad?.());
          const open = () => onSuccess("sample", { institution: { name: "Sample Bank" } });
          return { open, exit() {}, destroy() {}, submit() {} };
        },
      };`,
    }),
  );
}

export async function signUpWithBank(page: Page): Promise<string> {
  const email = await signUp(page);
  const response = await page.request.post("/api/connections", {
    data: { public_token: "sample", institution_name: "Sample Bank" },
  });
  expect(response.status(), "These tests need the sample bank. See the README.").toBe(201);
  await synced(page);
  return email;
}

export const region = (page: Page, name: string) => page.getByRole("region", { name, exact: true });

/** "-$1,205.80" becomes -120580. Whole cents, so amounts can be added and compared exactly. */
export function cents(text: string): number {
  const match = /[-+]?\$[\d,]+\.\d\d/.exec(text);
  if (!match) throw new Error(`No amount in "${text}"`);
  return Math.round(Number(match[0].replace(/[$,+]/g, "")) * 100);
}

/** The amount next to a label in a list of figures, such as Spent or Income. */
export async function figure(area: Locator, label: string): Promise<number> {
  const value = area
    .locator("dl.figures > div")
    .filter({ has: area.page().getByText(label, { exact: true }) })
    .locator("dd");
  return cents(await value.innerText());
}

/** "2027-01-05", counted from today. */
export function daysFromNow(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
