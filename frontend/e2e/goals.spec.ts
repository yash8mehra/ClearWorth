import { expect, type Page, test } from "@playwright/test";

import { cents, daysFromNow, region, signUp, signUpWithBank } from "./helpers";

type Fields = { name?: string; target?: string; saved?: string; date?: string };

async function fill(area: ReturnType<typeof region>, fields: Fields) {
  if (fields.name !== undefined) await area.getByLabel("Name").fill(fields.name);
  if (fields.target !== undefined) await area.getByLabel("Target amount").fill(fields.target);
  if (fields.saved !== undefined) await area.getByLabel("Saved so far").fill(fields.saved);
  if (fields.date !== undefined) await area.getByLabel(/^Target date/).fill(fields.date);
}

async function addGoal(page: Page, fields: Fields) {
  const form = region(page, "Add a goal");
  await fill(form, fields);
  await form.getByRole("button", { name: "Add goal" }).click();
  await expect(form.getByRole("status")).toHaveText(`Added ${fields.name!.trim()}.`);
}

test("adds, changes and deletes a goal, and each step survives a reload", async ({ page }) => {
  await signUpWithBank(page);
  await page.goto("/goals");
  await expect(page.getByText("What are you saving for?")).toBeVisible();
  await addGoal(page, { name: "  Trip  ", target: "1000", saved: "250.50", date: daysFromNow(20) });

  await page.reload();
  const card = region(page, "Trip");
  await expect(card.getByText("25%")).toBeVisible();
  await expect(card.getByText("$250.50")).toBeVisible();
  await expect(card.getByText(/^\$749\.50 to go by /)).toBeVisible();
  await expect(page.getByText("What are you saving for?")).toHaveCount(0);

  await card.getByRole("button", { name: "Change Trip" }).click();
  const form = region(page, "Change Trip");
  await expect(form.getByLabel(/^Target date/)).toHaveValue(daysFromNow(20));
  await fill(form, { name: "Long trip", target: "2000", saved: "500", date: "" });
  await form.getByRole("button", { name: "Save" }).click();
  await page.reload();
  const changed = region(page, "Long trip");
  await expect(changed.getByText("$1,500.00 to go.")).toBeVisible();
  await expect(changed.getByText("25%")).toBeVisible();

  // Saying no keeps it.
  page.once("dialog", (dialog) => dialog.dismiss());
  await changed.getByRole("button", { name: "Delete Long trip" }).click();
  await page.reload();
  await expect(changed).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await changed.getByRole("button", { name: "Delete Long trip" }).click();
  await expect(changed).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("What are you saving for?")).toBeVisible();
});

test("reaching a goal shows it, and going back below shows what is missing", async ({ page }) => {
  await signUpWithBank(page);
  await page.goto("/goals");
  await addGoal(page, { name: "Laptop", target: "1200", saved: "1199.99" });
  const card = region(page, "Laptop");
  // One cent short is not done.
  await expect(card.getByText("99%")).toBeVisible();
  await expect(card.getByText("$0.01 to go.")).toBeVisible();

  const save = async (saved: string) => {
    await card.getByRole("button", { name: "Change Laptop" }).click();
    const form = region(page, "Change Laptop");
    await fill(form, { saved });
    await form.getByRole("button", { name: "Save" }).click();
  };
  await save("1200");
  await expect(card.getByText("Reached")).toBeVisible();
  await expect(card.getByText("You have all of it.")).toBeVisible();
  await save("1300");
  await expect(card.getByText("You have $100.00 more than you needed.")).toBeVisible();
  await save("600");
  await expect(card.getByText("Reached")).toHaveCount(0);
  await expect(card.getByText("$600.00 to go.")).toBeVisible();
});

test("refuses a goal that makes no sense, and keeps what was typed", async ({ page }) => {
  await signUpWithBank(page);
  await page.goto("/goals");
  const form = region(page, "Add a goal");
  const add = form.getByRole("button", { name: "Add goal" });
  const attempts: Fields[] = [
    { name: "", target: "100" },
    { name: "   ", target: "100" },
    { name: "Trip", target: "" },
    { name: "Trip", target: "0" },
    { name: "Trip", target: "-5" },
    { name: "Trip", target: "10.999" },
    { name: "Trip", target: "10000000" },
    { name: "Trip", target: "100", saved: "-1" },
    { name: "Trip", target: "100", saved: "0", date: daysFromNow(0) },
  ];
  for (const attempt of attempts) {
    await fill(form, attempt);
    await add.click();
    expect(await form.locator("form").evaluate((el) => (el as HTMLFormElement).checkValidity())).toBe(
      false,
    );
  }
  const saved = await (await page.request.get("/api/goals")).json();
  expect(saved.goals).toEqual([]);

  // The server says no as well, and its reason is shown.
  await form.locator("form").evaluate((el) => el.setAttribute("novalidate", ""));
  await add.click();
  await expect(form.getByRole("alert")).toHaveText("Pick a date after today, or leave it empty.");
  await expect(form.getByLabel("Name")).toHaveValue("Trip");
});

test("the keyboard carries on where it was after changing a goal", async ({ page }) => {
  await signUp(page);
  await page.goto("/goals");
  await addGoal(page, { name: "Trip", target: "100" });
  const change = page.getByRole("button", { name: "Change Trip" });
  await change.press("Enter");
  const form = region(page, "Change Trip");
  await expect(form.getByLabel("Name")).toBeFocused();
  await form.getByRole("button", { name: "Cancel" }).press("Enter");
  await expect(change).toBeFocused();
  await change.press("Enter");
  await form.getByLabel("Saved so far").fill("57");
  await page.keyboard.press("Enter");
  await expect(region(page, "Trip").getByText("57%")).toBeVisible();
  await expect(change).toBeFocused();
});

test("a failed save says so, keeps the form, and works on the next try", async ({ page }) => {
  await signUpWithBank(page);
  await page.goto("/goals");
  await expect(page.getByText("What are you saving for?")).toBeVisible();
  await page.route("**/api/goals?*", (route) =>
    route.request().method() === "POST" ? route.abort() : route.continue(),
  );
  const form = region(page, "Add a goal");
  await fill(form, { name: "Trip", target: "100" });
  await form.getByRole("button", { name: "Add goal" }).click();
  await expect(form.getByRole("alert")).toContainText("Can't reach ClearWorth");
  await expect(form.getByLabel("Name")).toHaveValue("Trip");
  await page.unrouteAll();
  await form.getByRole("button", { name: "Add goal" }).click();
  await expect(region(page, "Trip")).toBeVisible();
  await expect(form.getByRole("alert")).toHaveCount(0);
});

test("says so when the goals can't be loaded", async ({ page }) => {
  await signUpWithBank(page);
  await page.route("**/api/goals?*", (route) =>
    route.fulfill({ status: 404, json: { detail: "Goals are away." } }),
  );
  await page.goto("/goals");
  await expect(page.getByRole("alert")).toHaveText("Goals are away.");
  await expect(page.getByText("What are you saving for?")).toHaveCount(0);
});

test("a goal can follow an account, which no other goal can follow then", async ({ page }) => {
  await signUpWithBank(page);
  await page.goto("/goals");
  const form = region(page, "Add a goal");
  const choice = form.getByLabel("Amount saved");
  await expect(choice.locator("option")).toHaveCount(3);
  await expect(choice).not.toContainText("Rewards Card");
  const option = choice.locator("option", { hasText: "Rainy Day Savings" });
  await choice.selectOption((await option.getAttribute("value"))!);
  await expect(form.getByLabel("Saved so far")).toHaveCount(0);
  await addGoal(page, { name: "Rainy day", target: "1000000" });

  const card = region(page, "Rainy day");
  await expect(card.getByText("Follows the balance of Rainy Day Savings ending 9054")).toBeVisible();
  const saved = cents(await card.locator(".figure").innerText());
  await expect(choice).not.toContainText("Rainy Day Savings");

  await page.getByRole("link", { name: "Transactions" }).click();
  const account = page.getByRole("button", { name: /^Rainy Day Savings/ });
  expect(cents(await account.innerText())).toBe(saved);

  // Back to typing the amount in, starting from the last balance.
  await page.getByRole("link", { name: "Goals", exact: true }).click();
  await card.getByRole("button", { name: "Change Rainy day" }).click();
  const change = region(page, "Change Rainy day");
  await change.getByLabel("Amount saved").selectOption("");
  await expect(change.getByLabel("Saved so far")).toHaveValue(String((saved / 100).toFixed(2)));
  await change.getByRole("button", { name: "Save" }).click();
  await expect(card.getByText("You keep the amount saved up to date")).toBeVisible();
  await expect(choice).toContainText("Rainy Day Savings");
});

test("goals stay when the bank is disconnected", async ({ page }) => {
  await signUpWithBank(page);
  await page.goto("/goals");
  const choice = region(page, "Add a goal").getByLabel("Amount saved");
  const option = choice.locator("option", { hasText: "Rainy Day Savings" });
  await choice.selectOption((await option.getAttribute("value"))!);
  await addGoal(page, { name: "Rainy day", target: "1000000" });
  const before = await region(page, "Rainy day").locator(".figure").innerText();

  await page.getByRole("link", { name: "Transactions" }).click();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Disconnect Demo Bank" }).click();
  await expect(page.getByRole("button", { name: "Connect the demo bank" })).toBeVisible();
  // The summary moves to the welcome page while there is no bank.
  await expect(region(page, "Saving goals").getByText(before)).toBeVisible();
  await page.getByRole("link", { name: "Goals", exact: true }).click();
  await expect(region(page, "Rainy day").locator(".figure")).toHaveText(before);
  await expect(page.getByRole("link", { name: "Spending" })).toHaveCount(0);
});

test("works before any bank is connected", async ({ page }) => {
  await signUp(page);
  await page.goto("/");
  await page.getByRole("link", { name: "Goals", exact: true }).click();
  await addGoal(page, { name: "Bike", target: "1000", saved: "290" });
  await expect(region(page, "Bike").getByText("29%")).toBeVisible();
  await expect(region(page, "Bike").getByText("of 1,000.00")).toBeVisible();
  await expect(region(page, "Add a goal").getByLabel("Amount saved")).toHaveCount(0);
});

test("a name is only ever text", async ({ page }) => {
  await signUpWithBank(page);
  await page.goto("/goals");
  const name = `<img src=x onerror="document.title='run'">`;
  await addGoal(page, { name, target: "100" });
  await expect(page.getByRole("heading", { name })).toBeVisible();
  await page.goto("/");
  await expect(region(page, "Summary").getByText(name)).toBeVisible();
  await expect(page).toHaveTitle("Overview | ClearWorth");
  await expect(page.locator("img")).toHaveCount(0);
});

test("one person can't see, change or delete another's goals", async ({ page, browser }) => {
  await signUp(page);
  const response = await page.request.post("/api/goals", {
    data: { name: "Private", target: "100" },
  });
  const { id } = await response.json();
  const other = await (await browser.newContext()).newPage();
  await signUp(other);
  expect((await (await other.request.get("/api/goals")).json()).goals).toEqual([]);
  const data = { name: "Taken", target: "1" };
  expect((await other.request.put(`/api/goals/${id}`, { data })).status()).toBe(404);
  expect((await other.request.delete(`/api/goals/${id}`)).status()).toBe(404);
  await page.goto("/goals");
  await expect(region(page, "Private")).toBeVisible();
});
