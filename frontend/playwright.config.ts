import { defineConfig } from '@playwright/test'

// Runs against an already-started planner (see ../scripts/e2e.sh, which starts a throwaway instance).
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://127.0.0.1:8010',
    channel: process.env.E2E_BROWSER_CHANNEL ?? 'chrome',
    headless: true,
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
  },
})
