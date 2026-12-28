import { expect, test } from "@playwright/test";

import { cents, figure, region, signUpWithBank } from "./helpers";

test("matches the Spending page for every period", async ({ page }) => {
  await signUpWithBank(page);
  await page.goto("/");
  const summary = region(page, "Summary");
  await expect(summary.getByText(/so far$/)).toBeVisible();
  const read = async () => ({
    spent: await figure(summary, "Spent"),
    income: await figure(summary, "Income"),
    saved: await figure(summary, "Saved"),
  });
  const now = await read();
  await summary.getByRole("button", { name: "Last month" }).click();
  await expect(summary.getByText(/so far$/)).toHaveCount(0);
  const last = await read();
  await summary.getByRole("button", { name: "12 months" }).click();
  await expect(summary.getByText(/^\w+ \d{4} to \w+ \d{4}/)).toBeVisible();
  const year = await read();
  for (const { spent, income, saved } of [now, last, year]) expect(saved).toBe(income - spent);
  // The categories add up to the total, with nothing lost in "other".
  const parts = await summary.locator(".summary-where .amount").allInnerTexts();
  expect(parts.map(cents).reduce((a, b) => a + b)).toBe(year.spent);

  await page.getByRole("link", { name: "Spending", exact: true }).click();
  const totals = page.locator("section.band");
  await expect(totals.getByText("So far this month.")).toBeVisible();
  const shown = async () => ({
    spent: await figure(totals, "Spending"),
    income: await figure(totals, "Income"),
    saved: await figure(totals, "Left over"),
  });
  expect(await shown()).toEqual(now);
  await page.getByRole("button", { name: "Previous month" }).click();
  await expect(totals.getByText("So far this month.")).toHaveCount(0);
  expect(await shown()).toEqual(last);

  const trend = region(page, "Month by month");
  const add = async (column: string) =>
    (await trend.locator(column).allInnerTexts()).map(cents).reduce((a, b) => a + b);
  await expect(trend.locator(".trend-row")).toHaveCount(12);
  expect(await add(".trend-out")).toBe(year.spent);
  expect(await add(".trend-in")).toBe(year.income);
});

test("matches the saved transactions, and the savings account's own", async ({ page }) => {
  await signUpWithBank(page);
  await page.goto("/");
  const summary = region(page, "Summary");
  await summary.getByRole("button", { name: "Last month" }).click();
  const income = await figure(summary, "Income");
  // The sample bank moves 800 to savings each month, which is neither income nor spending.
  await expect(summary.getByText(/\$800\.00 went into your savings accounts\./)).toBeVisible();

  const category = summary.locator(".summary-where li").first();
  const total = cents(await category.locator(".amount").innerText());
  await category.getByRole("link").click();
  await expect(page.locator(".row").first()).toBeVisible();
  const amounts = await page.locator(".row-amount").allInnerTexts();
  expect(amounts.map(cents).reduce((a, b) => a + b)).toBe(total);
  expect(income).toBe(2 * 184000);
});

test("follows a corrected category", async ({ page }) => {
  await signUpWithBank(page);
  await page.goto("/");
  const summary = region(page, "Summary");
  await summary.getByRole("button", { name: "Last month" }).click();
  const before = await figure(summary, "Spent");
  await page.goto("/transactions?search=Maple+Street");
  await page.getByRole("button", { name: /change the category of Maple Street/ }).first().click();
  await page.getByLabel(/^Category for/).selectOption("TRANSFER");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("button", { name: "Save" })).toHaveCount(0);
  await page.getByRole("link", { name: "Overview" }).click();
  await summary.getByRole("button", { name: "Last month" }).click();
  await expect.poll(() => figure(summary, "Spent")).toBe(before - 125000);
});

test("shows how the goals are going, and has something to say without any", async ({ page }) => {
  await signUpWithBank(page);
  await page.goto("/");
  const goals = region(page, "Saving goals");
  await goals.getByRole("link", { name: "Add a goal" }).click();
  await expect(page).toHaveURL("/goals");
  for (const [name, target, saved] of [
    ["One", "100", "100"],
    ["Two", "100", "50"],
    ["Three", "100", "0"],
    ["Four", "100", "10"],
  ]) {
    const data = { name, target, saved };
    expect((await page.request.post("/api/goals", { data })).status()).toBe(201);
  }
  await page.goto("/");
  await expect(goals.getByText("1 of 4 reached.")).toBeVisible();
  await expect(goals.getByText("50%")).toBeVisible();
  await expect(goals.getByText("$50.00 of $100.00")).toBeVisible();
  // The one that is done gives its place to the ones that aren't.
  await expect(goals.getByText("One", { exact: true })).toHaveCount(0);
  await expect(goals.getByText("And 1 more goal.")).toBeVisible();
});

test("reads well when the bank has no transactions yet", async ({ page }) => {
  await signUpWithBank(page);
  // The sample bank always has two years of history, so an empty answer stands in for a new bank.
  const empty = { currency: null, other_currency_count: 0, history_start: null, months: [] };
  await page.route("**/api/reports/summary?*", (route) => route.fulfill({ json: empty }));
  await page.goto("/");
  const summary = region(page, "Summary");
  await expect(summary.getByText(/^No transactions in the last 12 months/)).toBeVisible();
  await expect(summary.getByRole("button")).toHaveCount(0);
  await expect(summary.getByText(/NaN|undefined|null/)).toHaveCount(0);
  await expect(summary.getByRole("link", { name: "Add a goal" })).toBeVisible();
});
