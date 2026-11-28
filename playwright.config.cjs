const { defineConfig } = require("@playwright/test");

// Starts the mocked Supabase API and Next.js app for browser tests.
module.exports = defineConfig({
  testDir: "./tests/e2e",
  timeout: 30_000,
  workers: 1,
  expect: { timeout: 8_000 },
  use: {
    baseURL: "http://127.0.0.1:3100",
    browserName: "chromium",
    headless: true
  },
  webServer: {
    command: "node tests/e2e/fixture-server.cjs",
    url: "http://127.0.0.1:3100",
    reuseExistingServer: false,
    timeout: 120_000
  },
  reporter: "list"
});
