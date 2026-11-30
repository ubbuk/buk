import { defineConfig } from "@playwright/test";

// Light горимын шалгалт: ажиллаж буй апп (E2E_BASE_URL, анхдагч :3001) + e2e/.auth дахь хадгалсан session. Зөвхөн унших.
const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3001";

export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/light-theme.pw.ts",
  globalSetup: "./e2e/global-setup.ts",
  timeout: 120_000,
  workers: 2,
  reporter: [["list"]],
  outputDir: "e2e/results-light",
  use: { baseURL, browserName: "chromium", ...(process.env.E2E_CHANNEL ? { channel: process.env.E2E_CHANNEL } : {}) },
});
