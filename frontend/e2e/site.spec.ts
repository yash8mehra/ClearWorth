import { expect, test } from "@playwright/test";

import { region, signUpWithBank } from "./helpers";

const PAGES = ["/", "/spending", "/forecast", "/goals", "/transactions"];

test("no page breaks the content policy or logs an error", async ({ page }) => {
  const problems: string[] = [];
  page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
  page.on("pageerror", (error) => problems.push(error.message));
  await signUpWithBank(page);
  for (const path of PAGES) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
  }
  expect(problems).toEqual([]);
});

test("the site sends its protective headers", async ({ request }) => {
  const site = (await request.get("/")).headers();
  expect(site["content-security-policy"]).toContain("default-src 'self'");
  expect(site["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(site["content-security-policy"]).toContain("form-action 'self'");
  const api = (await request.get("/api/auth/me")).headers();
  expect(api["content-security-policy"]).toContain("default-src 'none'");
  expect(api["cache-control"]).toBe("no-store");
  for (const headers of [site, api]) expect(headers["x-content-type-options"]).toBe("nosniff");
  expect((await request.get("/api/docs")).status()).toBe(404);
});

test("another website can't log a visitor in", async ({ page, context, baseURL }) => {
  // A page on another site that sends a form to ClearWorth, the way an attacker's would.
  await page.route("http://evil.test/", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<form method="post" action="${baseURL}/api/auth/demo"><button>Win</button></form>`,
    }),
  );
  await page.goto("http://evil.test/");
  await page.getByRole("button", { name: "Win" }).click();
  await expect(page.getByText("This request came from another website.")).toBeVisible();
  expect(await context.cookies(baseURL)).toEqual([]);
});

test.describe("on a small phone", () => {
  test.use({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });

  test("every page fits, and a goal can be added", async ({ page }) => {
    const fits = async (what: string) => {
      const [content, screen] = await page.evaluate(() => [
        document.documentElement.scrollWidth,
        document.documentElement.clientWidth,
      ]);
      expect(content, what).toBeLessThanOrEqual(screen!);
    };
    await signUpWithBank(page);
    for (const path of PAGES) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      await fits(path);
    }
    await page.getByRole("link", { name: "Goals", exact: true }).tap();
    const form = region(page, "Add a goal");
    const name = "Averyveryverylongnamewithoutanyspacesinitatallforagoalindeed";
    await form.getByLabel("Name").fill(name);
    await form.getByLabel("Target amount").fill("9999999.99");
    await form.getByRole("button", { name: "Add goal" }).tap();
    await expect(page.getByText("$9,999,999.99 to go.")).toBeVisible();
    await fits("the new goal");
    await page.getByRole("button", { name: `Change ${name}` }).tap();
    await expect(region(page, `Change ${name}`)).toBeVisible();
    await fits("changing a goal");
    await page.goto("/");
    await expect(region(page, "Saving goals").getByText(name)).toBeVisible();
    await fits("the summary with a long name");
  });
});
