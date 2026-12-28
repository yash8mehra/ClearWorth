import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

import { siteFiles } from "./site-files.ts";

export default defineConfig({
  plugins: [react(), siteFiles(process.env.SITE_URL, process.env.VITE_SIGNUPS_OPEN !== "false")],
  // Small fonts built into the CSS are blocked by the site's content security policy.
  build: { assetsInlineLimit: 0 },
  server: {
    // The browser talks to one origin, so the session cookie works as it does in production.
    proxy: { "/api": "http://localhost:8000" },
  },
  test: { include: ["src/**/*.test.{ts,tsx}"], environment: "jsdom", setupFiles: "./src/test-setup.ts" },
});
