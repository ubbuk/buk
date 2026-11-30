import { defineConfig } from "@playwright/test";

// The printable order sheet (/requests/[id]/print) against an app instance wired to the ISOLATED test database
// (see e2e/testdb/guard.ts: nothing runs unless DATABASE_URL names ubbuk_procurement_test on 127.0.0.1:5434).
// Start the app by hand first (next dev -p 3003 with the test DATABASE_URL, STORAGE_DRIVER=local).
// Run:  E2E_CHANNEL=msedge npx playwright test -c playwright.print.config.ts   (bundled Chromium does not start on this machine)
export default defineConfig({
  testDir: "./e2e/print",
  testMatch: "**/*.print.ts",
  timeout: 120_000,
  workers: 1,
  reporter: [["list"]],
  outputDir: "e2e/results-print",
  use: { baseURL: "http://localhost:3003", browserName: "chromium", channel: process.env.E2E_CHANNEL || undefined, trace: "off" },
});
