import { readFile } from "node:fs/promises";

import { expect, test } from "@playwright/test";

import { cents, region, signUpWithBank } from "./helpers";

test.beforeEach(async ({ page }) => {
  await signUpWithBank(page);
});

test("the balance graph can be read with the arrow keys", async ({ page }) => {
  await page.goto("/");
  const graph = region(page, "Balance");
  await expect(graph.getByText(/in the bank/)).toBeVisible();
  const slider = graph.getByRole("slider");
  const today = await slider.getAttribute("aria-valuetext");
  await slider.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(slider).not.toHaveAttribute("aria-valuetext", today!);
  // The days ahead are added to the graph once the forecast is in.
  await expect.poll(async () => Number(await slider.getAttribute("aria-valuemax"))).toBeGreaterThan(182);
  await page.keyboard.press("End");
  await expect(slider).toHaveAttribute("aria-valuetext", /[Aa]bout/);
});

test("searches, filters by account and pages without repeating anything", async ({ page }) => {
  await page.goto("/transactions");
  const rows = page.locator(".row");
  await expect(rows).toHaveCount(50);
  await page.getByRole("button", { name: "Show older transactions" }).click();
  await expect(rows).toHaveCount(100);

  await page.getByRole("button", { name: /^Rainy Day Savings/ }).click();
  await expect(page.locator(".row-name").filter({ hasNotText: "Transfer from checking" })).toHaveCount(0);
  await page.getByRole("button", { name: "All accounts" }).click();

  const search = page.getByRole("searchbox");
  await search.fill("streamly");
  await expect(page.locator(".row-name").filter({ hasNotText: "Streamly" })).toHaveCount(0);
  await expect(rows.first()).toBeVisible();
  // Wildcards are searched for as plain text.
  await search.fill("%");
  await expect(page.getByText('No transactions match "%".')).toBeVisible();
  await page.reload();
  await expect(search).toHaveValue("%");
});

test("downloads the same transactions it shows", async ({ page }) => {
  await page.goto("/transactions?search=Streamly");
  const rows = page.locator(".row");
  await expect(rows.first()).toBeVisible();
  const shown = (await page.locator(".row-amount").allInnerTexts()).map(cents);
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download CSV" }).click();
  const lines = (await readFile(await (await download).path(), "utf8")).trim().split(/\r?\n/);
  expect(lines[0]).toBe("Date,Name,Amount,Currency,Category,Account,Pending,Purpose,Counted as");
  // Money out is negative in the file.
  const saved = lines.slice(1).map((line) => -Math.round(Number(line.split(",")[2]) * 100));
  expect(saved).toEqual(shown);
});

test("budgets are kept after a reload, and say when they are over", async ({ page }) => {
  await page.goto("/spending");
  await page.getByRole("button", { name: "Previous month" }).click();
  const budgets = region(page, "Budgets");
  await budgets.getByLabel("Category").selectOption("RENT_AND_UTILITIES");
  await budgets.getByLabel("Monthly limit").fill("100");
  await budgets.getByRole("button", { name: "Add budget" }).click();
  await expect(budgets.getByText(/ over$/)).toBeVisible();

  await budgets.getByRole("button", { name: "Change Rent and utilities budget" }).click();
  await budgets.getByLabel("Monthly limit").fill("9000");
  await budgets.getByRole("button", { name: "Save" }).click();
  await expect(budgets.getByText(/ left$/)).toBeVisible();
  await page.reload();
  await expect(budgets.getByText(/of \$9,000\.00$/)).toBeVisible();
  await budgets.getByRole("button", { name: "Remove Rent and utilities budget" }).click();
  await expect(budgets.getByText(/of \$9,000\.00$/)).toHaveCount(0);

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(budgets.getByText(/of \$9,000\.00$/)).toBeVisible();
  await page.reload();
  await expect(budgets.getByText(/of \$9,000\.00$/)).toBeVisible();
});

test("the forecast shows ranges and how far off it has been", async ({ page }) => {
  await page.goto("/forecast");
  await expect(page.locator(".big-figure")).toHaveText(/^\$[\d,]+ to \$[\d,]+$/);
  const past = region(page, "How close it has been");
  await past.getByText("Show each month").click();
  await expect(past.locator("tbody tr")).toHaveCount(12);
});

test("disconnecting asks first, then removes the transactions", async ({ page }) => {
  await page.goto("/transactions");
  const disconnect = page.getByRole("button", { name: "Disconnect Demo Bank" });
  page.once("dialog", (dialog) => dialog.dismiss());
  await disconnect.click();
  await expect(page.locator(".row").first()).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await disconnect.click();
  await expect(page.getByRole("button", { name: "Connect the demo bank" })).toBeVisible();
  const left = await (await page.request.get("/api/transactions")).json();
  expect(left.transactions).toEqual([]);
});
