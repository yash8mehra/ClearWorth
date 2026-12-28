import { defineConfig, devices } from "@playwright/test";

/** Tests run against a full copy of ClearWorth that is already up. See the README. */
export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  workers: 4,
  reporter: "list",
  // Sync jobs run one at a time, so a test can wait behind the others.
  expect: { timeout: 15_000 },
  use: {
    baseURL: process.env.BASE_URL ?? "http://localhost:8090",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: devices["Desktop Chrome"] }],
});
