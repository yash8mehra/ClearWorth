import { expect, type Page, test } from "@playwright/test";

import { figure, region, signUp, signUpWithBank } from "./helpers";

/** Last month, so that every day of it has passed. */
const LAST = new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1);
const YEAR = LAST.getFullYear();
const MONTH = String(LAST.getMonth() + 1).padStart(2, "0");
const us = (day: string) => `${MONTH}/${day}/${YEAR}`;

// The same story as backend/tests/statements.py, where the totals are worked out by hand.
const BOFA = `Description,,Summary Amt.
Beginning balance as of ${us("01")},,"2,000.00"

Date,Description,Amount,Running Bal.
${us("01")},Beginning balance as of ${us("01")},,"2,000.00"
${us("03")},"ACME CORP DES:PAYROLL ID:00123 INDN:ANA EXAMPLE CO ID:9111 PPD","2,400.00","4,400.00"
${us("04")},"OAKWOOD APARTMENTS DES:RENT ID:88 INDN:ANA EXAMPLE CO ID:77 PPD","-1,200.00","3,200.00"
${us("06")},"TRADER JOE'S #552 ${us("05").slice(0, 5)} PURCHASE SEATTLE WA","-86.40","3,113.60"
${us("10")},"PAYPAL DES:INST XFER ID:SPOTIFY INDN:ANA EXAMPLE CO ID:PAYPALSI77 WEB","-11.99","3,101.61"
${us("12")},"PAYPAL DES:TRANSFER ID:1034 INDN:ANA EXAMPLE CO ID:PAYPALSD11 PPD","300.00","3,401.61"
${us("16")},"CASH APP DES:CASH OUT ID:T2 INDN:ANA EXAMPLE CO ID:98 PPD","150.00","3,551.61"
${us("18")},"PAYPAL DES:INST XFER ID:CANVA INDN:ANA EXAMPLE CO ID:PAYPALSI77 WEB","-45.00","3,506.61"
${us("20")},"Zelle payment to SAM LEE for ""dinner""; Conf# a1b2","-30.00","3,476.61"
${us("23")},"PAYPAL DES:INST XFER ID:MKTPL 4029 INDN:ANA EXAMPLE CO ID:PAYPALSI77 WEB","-25.00","3,451.61"
`;

const PAYPAL = `"Date","Time","TimeZone","Name","Type","Status","Currency","Gross","Fee","Net","Transaction ID","Balance"
"${us("05")}","09:00:00","PST","Birch Studio","Website Payment","Completed","USD","500.00","-17.95","482.05","P1","482.05"
"${us("09")}","08:00:00","PST","","Bank Deposit to PP Account","Completed","USD","11.99","0.00","11.99","P2","494.04"
"${us("09")}","08:00:00","PST","Spotify","Express Checkout Payment","Completed","USD","-11.99","0.00","-11.99","P3","482.05"
"${us("11")}","10:00:00","PST","","General Withdrawal","Completed","USD","-300.00","0.00","-300.00","P4","182.05"
"${us("17")}","11:00:00","PST","Canva","PreApproved Payment Bill User Payment","Completed","USD","-45.00","0.00","-45.00","P5","182.05"
"${us("21")}","12:00:00","PST","Supply Mill","Express Checkout Payment","Completed","USD","-25.00","0.00","-25.00","P7","182.05"
"${us("24")}","13:00:00","PST","Harbor Cafe","Website Payment","Completed","USD","220.00","-7.68","212.32","P8","394.37"
`;

const CASH_APP = `Transaction ID,Date,Transaction Type,Currency,Amount,Fee,Net Amount,Asset Type,Asset Price,Asset Amount,Status,Notes,Name of sender/receiver,Account
c1,${YEAR}-${MONTH}-07 12:00:00 EST,Received P2P,USD,$80.00,$0,$80.00,,,,PAYMENT DEPOSITED,tutoring,Jordan Fox,Your Cash
c2,${YEAR}-${MONTH}-10 12:00:00 EST,Sent P2P,USD,-$20.00,$0,-$20.00,,,,PAYMENT SENT,pizza,Riley Park,Your Cash
c3,${YEAR}-${MONTH}-14 12:00:00 EST,Cash out,USD,-$150.00,$0,-$150.00,,,,TRANSFER SENT,,,Bank of America 4821
`;

async function addAccount(page: Page, provider: string, name: string, business: boolean, csv: string) {
  const form = region(page, "Add an account");
  await form.getByLabel("Where is it?").selectOption(provider);
  await form.getByLabel("Your name for it").fill(name);
  await form.getByLabel(business ? "Business" : "Personal").check();
  await form.getByRole("button", { name: "Add account" }).click();

  const card = region(page, name);
  await card.getByLabel("Pick a CSV file").setInputFiles({
    name: `${name}.csv`,
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  await card.getByRole("button", { name: /^Add \d+ transactions$/ }).click();
  await expect(card.getByText(/^\d+ transactions|\d+ transactions, /)).toBeVisible();
}

async function addAllThree(page: Page) {
  await signUp(page);
  await page.goto("/");
  await page.getByRole("link", { name: "Add each account" }).click();
  await addAccount(page, "Bank of America", "Everyday", false, BOFA);
  await addAccount(page, "PayPal", "Studio", true, PAYPAL);
  await addAccount(page, "Cash App", "Pocket", false, CASH_APP);
}

const spending = (page: Page) => page.locator(".band");

async function openLastMonth(page: Page) {
  await page.getByRole("link", { name: "Spending", exact: true }).click();
  await page.getByRole("button", { name: "Previous month" }).click();
}

async function totals(page: Page, account: string) {
  await page.getByLabel("Account", { exact: true }).selectOption({ label: account });
  await expect(page.locator(".graph-stale")).toHaveCount(0);
  await expect(spending(page).locator("dl.figures")).toBeVisible();
  return [await figure(spending(page), "Income"), await figure(spending(page), "Spending")];
}

test("a bank, a PayPal business and Cash App add up without counting anything twice", async ({
  page,
}) => {
  await addAllThree(page);

  // $25.00 to Supply Mill is in two files, under names that don't settle it.
  const review = region(page, "Is this the same money?");
  await expect(review.getByText("Is this one purchase, listed twice?")).toBeVisible();
  await openLastMonth(page);
  await expect(page.getByText(/1 possible transfer or duplicate needs your answer/)).toBeVisible();
  await expect.poll(() => totals(page, "All accounts")).toEqual([320000, 146902]);

  await page.getByRole("link", { name: "Check it" }).click();
  await review.getByRole("button", { name: "Yes, count it once" }).click();
  await expect(review).toHaveCount(0);

  await openLastMonth(page);
  await expect.poll(() => totals(page, "All accounts")).toEqual([320000, 144402]);
  await expect.poll(() => totals(page, "Personal accounts")).toEqual([248000, 133640]);
  await expect.poll(() => totals(page, "Business accounts")).toEqual([72000, 10762]);
  await expect.poll(() => totals(page, "Everyday")).toEqual([240000, 131640]);
  await expect.poll(() => totals(page, "Pocket")).toEqual([8000, 2000]);

  // The total leads to exactly the transactions behind it.
  await page.getByLabel("Account", { exact: true }).selectOption({ label: "Business accounts" });
  await expect(page.getByText("Counts Studio.")).toBeVisible();
  await page.getByRole("link", { name: "$107.62" }).click();
  await expect(page.getByText("5 transactions, $107.62 spent")).toBeVisible();
  await expect(page.locator(".row")).toHaveCount(5);
  await page.reload();
  await expect(page.locator(".row")).toHaveCount(5);
});

test("a match can be opened, undone and made again", async ({ page }) => {
  await addAllThree(page);
  await page.goto("/transactions?search=canva&accounts=personal");
  const row = page.locator(".row");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Counted as Canva in Studio, paid from Everyday, not counted");
  await row.getByRole("button", { name: /change the match/ }).click();
  await row.getByRole("button", { name: "They're not the same" }).click();
  await expect(row).toContainText("Uncategorized, Everyday");
  await row.getByRole("button", { name: /change the category/ }).click();
  await row.getByRole("button", { name: "They're the same" }).click();
  await expect(row).toContainText("not counted");
});

test("an account can be renamed, moved to business and removed", async ({ page }) => {
  await signUpWithBank(page);
  await page.goto("/accounts");
  await page.getByRole("button", { name: "Change Rewards Card" }).click();
  const form = page.getByRole("form", { name: "Change Rewards Card" });
  await form.getByLabel("Name").fill("Work card");
  await form.getByLabel("Business").check();
  await form.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { name: "Work card Business" })).toBeVisible();

  await addAccount(page, "Cash App", "Pocket", false, CASH_APP);
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Remove Pocket" }).click();
  await expect(region(page, "Pocket")).toHaveCount(0);
});

test("a file that can't be used says why, and adds nothing", async ({ page }) => {
  await addAllThree(page);
  await page.getByRole("button", { name: "Add a file to Everyday" }).click();
  const card = region(page, "Everyday");
  const file = (csv: string) => ({ name: "a.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await card.getByLabel("Pick a CSV file").setInputFiles(file("hello"));
  await expect(card.getByRole("alert")).toContainText("doesn't look like a transactions file");
  await card.getByLabel(/^Pick/).setInputFiles(file(PAYPAL));
  await expect(card.getByRole("alert")).toContainText("This is a PayPal file");
  await card.getByLabel(/^Pick/).setInputFiles(file(BOFA));
  await expect(card.getByText("Nothing new. Everything in it is here already.")).toBeVisible();
  await expect(card.getByRole("button", { name: "Add 0 transactions" })).toBeDisabled();
});
