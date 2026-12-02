import { defineConfig, devices } from '@playwright/test'

// Signed-out smoke suite against a live address. Run:
//   BASE_URL=https://www.example.com npx playwright test -c playwright.smoke.config.ts
export default defineConfig({
  testDir: './tests/e2e',
  testMatch: '**/*.spec.ts',
  timeout: 45_000,
  retries: 1,
  reporter: [['list']],
  use: {
    trace: 'retain-on-failure',
    // Optional: point at a Chromium you already have (CHROMIUM_PATH=/path/to/chrome).
    launchOptions: process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] } : {},
  },
  projects: [
    { name: 'pixel7', use: { ...devices['Pixel 7'] } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
  ],
})
