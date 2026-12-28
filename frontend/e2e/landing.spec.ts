import { expect, test } from "@playwright/test";

test("the lake answers the sliders and the buoy", async ({ page }) => {
  await page.goto("/");
  const lake = page.getByRole("slider", { name: "Day to look at" });
  await expect(lake).toHaveAttribute("aria-valuetext", /^Today, \$2,400$/);
  const box = (await lake.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5);
  await expect(lake).not.toHaveAttribute("aria-valuenow", "0");

  await page.getByRole("slider", { name: /^Each paycheck/ }).fill("0");
  await expect(page.getByText(/^The lake runs dry on /)).toBeVisible();
});

test("the dive draws its pictures on the way down, and ends at the demo", async ({ page }) => {
  await page.goto("/");
  const payday = page.locator(".payday .big-figure");
  await expect(payday).toHaveText("$2,140.00");
  await payday.scrollIntoViewIfNeeded();
  await page.mouse.move(400, 300);
  await page.mouse.wheel(0, 700);
  await expect(payday).toHaveText("$723.00");

  const button = page.getByRole("button", { name: "Try a demo account" }).last();
  await button.scrollIntoViewIfNeeded();
  await button.click();
  await expect(page.getByRole("link", { name: "Demo account" })).toBeVisible();
  // The dashboard starts at its top, not where the long page was.
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
});

test.describe("with less motion", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } });

  test("shows the finished pictures without any scrolling", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator(".payday .big-figure")).toHaveText("$723.00");
  });
});
