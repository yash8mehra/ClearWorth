import { expect, type Page, test } from "@playwright/test";

import { daysFromNow, region, signUp, signUpWithBank } from "./helpers";

/** Everything the site keeps or works out about someone's real money. */
async function realData(page: Page): Promise<string[]> {
  const paths = [
    "connections",
    "transactions",
    "budgets",
    "goals",
    "reports/summary",
    "reports/balances",
    "reports/forecast",
    "reports/upcoming",
  ];
  return Promise.all(
    paths.map(async (path) => (await page.request.get(`/api/${path}`)).text()),
  );
}

const headline = (page: Page) => page.locator(".what-if-summary .figure");
const saveButton = (page: Page) => page.getByRole("button", { name: "Save scenario" });

async function addCar(page: Page) {
  await page.getByRole("button", { name: "Buy something with a loan" }).click();
  await page.getByLabel("Price").fill("30,000");
  await page.getByLabel("APR, in %").fill("7");
  await page.getByLabel("Loan term, in months").fill("60");
}

for (const [size, viewport] of [
  ["desktop", { width: 1280, height: 900 }],
  ["phone", { width: 390, height: 844 }],
] as const) {
  test.describe(`on a ${size}`, () => {
    test.use({ viewport });

    test("plans a car and a job that pays less, and leaves real data alone", async ({ page }) => {
      await signUpWithBank(page);
      await page.request.post("/api/goals", {
        data: { name: "Trip", target: "2400", saved: "400", target_date: daysFromNow(700) },
      });
      const before = await realData(page);
      await page.goto("/");
      await page.getByRole("link", { name: "What if" }).click();

      await addCar(page);
      await expect(page.getByText("Worked out: $594.04")).toBeVisible();
      await expect(headline(page)).toHaveText("You'd have $594.04 less per month");
      await expect(page.getByText(/\$5,642\.12 of interest in total\. Paid off in/)).toBeVisible();
      const table = region(page, "Side by side");
      await expect(table.getByRole("row", { name: /^Left over/ })).toContainText("-$594");
      await expect(region(page, "Your goals").getByText("Trip")).toBeVisible();

      // A payment that contradicts the rest, and then one that never pays it off.
      await page.getByLabel("Monthly payment").fill("450");
      await expect(page.getByText(/^These numbers contradict each other/)).toBeVisible();
      await page.getByLabel("Loan term, in months").fill("");
      await page.getByLabel("Monthly payment").fill("150");
      await expect(page.getByText(/would never pay this loan off/)).toBeVisible();
      await page.getByLabel("Monthly payment").fill("");
      await page.getByLabel("Loan term, in months").fill("60");
      await page.getByLabel("Name of this scenario").fill("Buy the car");
      await saveButton(page).click();
      await expect(page.getByText("Saved", { exact: true })).toBeVisible();

      const choice = page.getByLabel("Scenario", { exact: true });
      await choice.selectOption({ label: "New scenario" });
      await page.getByRole("button", { name: "Change my income" }).click();
      await page.getByLabel("Take-home pay a month now").fill("3680");
      await page.getByLabel("Take-home pay a month after").fill("3400");
      await expect(headline(page)).toHaveText("You'd have $280.00 less per month");
      await page.getByLabel("Name of this scenario").fill("New job");
      await saveButton(page).click();
      await expect(page.getByText("Saved", { exact: true })).toBeVisible();

      // Both at once, kept as a scenario of its own.
      await addCar(page);
      await expect(headline(page)).toHaveText("You'd have $874.04 less per month");
      await page.getByLabel("Name of this scenario").fill("Car and job");
      await page.getByRole("button", { name: "Save as a copy" }).click();
      const compare = region(page, "Compare your scenarios");
      await expect(compare.getByRole("row", { name: /^Car and job/ })).toContainText("-$874.04");
      await page.reload();
      await expect(compare.getByRole("row", { name: /^Buy the car/ })).toContainText("-$594.04");
      await expect(compare.getByRole("row", { name: /^New job/ })).toContainText("-$280.00");

      // Change one, then delete it.
      await compare.getByRole("button", { name: "New job" }).click();
      await page.getByLabel("Take-home pay a month after").fill("3600");
      await page.getByRole("button", { name: "Save changes" }).click();
      await expect(page.getByText("Saved", { exact: true })).toBeVisible();
      await page.reload();
      await expect(compare.getByRole("row", { name: /^New job/ })).toContainText("-$80.00");
      await compare.getByRole("button", { name: "New job" }).click();
      page.once("dialog", (dialog) => dialog.accept());
      await page.getByRole("button", { name: "Delete" }).click();
      await expect(compare.getByRole("row", { name: /^New job/ })).toHaveCount(0);

      expect(await realData(page)).toEqual(before);
    });
  });
}

test("asks for numbers without a bank, and remembers them", async ({ page }) => {
  await signUp(page);
  await page.goto("/what-if");
  await expect(page.getByText(/enough bank data to work out your balance, monthly income and/)).toBeVisible();
  await page.getByLabel("Balance today").fill("1000");
  await page.getByLabel("Income a month").fill("2,000");
  await page.getByLabel("Spending a month").fill("abc");
  await expect(page.getByText("Enter a number, such as 1250 or 1,250.50.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save assumptions" })).toBeDisabled();
  await page.getByLabel("Spending a month").fill("1900");
  await page.getByRole("button", { name: "Save assumptions" }).click();
  await expect(region(page, "Assumptions").getByText("Saved", { exact: true })).toBeVisible();
  await page.reload();
  await expect(headline(page)).toHaveText("4,600.00");

  await page.getByRole("button", { name: "Other cost or income" }).click();
  await page.getByLabel("Amount").fill("300");
  await expect(page.getByText(/^You'd run out of money/)).toBeVisible();
});

test("a failed save says so, and keeps what was typed", async ({ page }) => {
  await signUpWithBank(page);
  await page.goto("/what-if");
  await addCar(page);
  await page.getByLabel("Name of this scenario").fill("Car");
  await page.route("**/api/what-if/scenarios", (route) => route.abort());
  await saveButton(page).click();
  await expect(page.getByRole("alert")).toContainText("Can't reach ClearWorth");
  await expect(page.getByLabel("Price")).toHaveValue("30,000");
  await page.unrouteAll();
  await saveButton(page).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
});

test("fits a small phone, even with the longest names and amounts", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await signUpWithBank(page);
  await page.goto("/what-if");
  await page.getByRole("button", { name: "Buy something with a loan" }).click();
  const name = "Averyveryverylongnamewithoutanyspacesinitatallforaplanindeed";
  await page.getByLabel("What is it?").fill(name);
  await page.getByLabel("Price").fill("9999999.99");
  await page.getByLabel("APR, in %").fill("100");
  await page.getByLabel("Loan term, in months").fill("480");
  await page.getByLabel("Name of this scenario").fill(name);
  await saveButton(page).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "10 years" }).click();
  const [content, screen] = await page.evaluate(() => [
    document.documentElement.scrollWidth,
    document.documentElement.clientWidth,
  ]);
  expect(content).toBeLessThanOrEqual(screen!);
});
