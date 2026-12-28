import { expect, test } from "@playwright/test";

import { region, signUpWithBank } from "./helpers";

const PAGES = ["/", "/spending", "/forecast", "/what-if", "/goals", "/transactions", "/accounts", "/account"];
const EMAIL_PAGES = ["/forgot", "/reset", "/reset#x", "/confirm#x"];

test("no page breaks the content policy or logs an error", async ({ page }) => {
  const problems: string[] = [];
  page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
  page.on("pageerror", (error) => problems.push(error.message));
  await signUpWithBank(page);
  for (const path of [...PAGES, ...EMAIL_PAGES]) {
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

test("public pages say what they are, and wrong addresses are a 404", async ({ request, page }) => {
  for (const [path, title] of [
    ["/", "ClearWorth: see how deep your money runs"],
    ["/login", "Log in | ClearWorth"],
    ["/signup", "Create an account | ClearWorth"],
    ["/privacy", "Privacy policy | ClearWorth"],
    ["/terms", "Terms and conditions | ClearWorth"],
  ] as const) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(200);
    const html = await response.text();
    expect(html).toContain(`<title>${title}</title>`);
    expect(html.match(/<meta name="description"/g), path).toHaveLength(1);
    expect(html).toContain("/preview.png");
  }
  expect((await request.get("/spending")).status()).toBe(200);
  expect((await request.get("/assets/missing.js")).status()).toBe(404);
  expect(await (await request.get("/robots.txt")).text()).toContain("Sitemap: http");
  expect(await (await request.get("/sitemap.xml")).text()).toContain("/privacy</loc>");

  expect((await page.goto("/no-such-page"))?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "This page drifted off" })).toBeVisible();
  await page.getByRole("link", { name: "Back to ClearWorth" }).click();
  await expect(page.getByRole("heading", { name: "See how deep your money runs" })).toBeVisible();
});

test("a slash at the end is dropped, and never leads to another website", async ({ request }) => {
  const page = await request.get("/privacy/", { maxRedirects: 0 });
  expect(page.status()).toBe(301);
  expect(page.headers()["location"]).toBe("/privacy");
  for (const path of ["/%5Cevil.test/", "/%5C%5Cevil.test/", "/%2F%5Cevil.test/"]) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(404);
    expect(response.headers()["location"], path).toBeUndefined();
  }
});

test("a public copy only answers over https", async ({ request }) => {
  const plain = await request.get("/privacy?from=mail", {
    headers: { "X-Forwarded-Proto": "http" },
    maxRedirects: 0,
  });
  expect(plain.status()).toBe(301);
  expect(plain.headers()["location"]).toMatch(/^https:\/\/[^/]+\/privacy\?from=mail$/);
  const secure = await request.get("/privacy", { headers: { "X-Forwarded-Proto": "https" } });
  expect(secure.headers()["strict-transport-security"]).toBe("max-age=31536000");
  // Your own computer has no https, so it must not be told to insist on it.
  expect((await request.get("/")).headers()["strict-transport-security"]).toBeUndefined();
});

test("another website can't log a visitor in", async ({ page, context, baseURL }) => {
  // A page on another site that sends a form to ClearWorth, the way an attacker's would.
  await page.route("http://evil.test/", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<form method="post" action="${baseURL}/api/auth/login"><button>Win</button></form>`,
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
    const open = ["/", "/login", "/signup", "/privacy", "/terms", "/no-such-page"];
    for (const path of [...open, ...EMAIL_PAGES]) {
      await page.goto(path);
      await fits(path);
    }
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
