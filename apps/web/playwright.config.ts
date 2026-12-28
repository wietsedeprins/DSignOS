import { defineConfig, devices } from '@playwright/test';

/**
 * Drives the real dashboard, API and worker in a browser. Needs `pnpm infra:up`, `pnpm db:migrate` and
 * `pnpm db:seed`. Uses the servers of `pnpm dev` when they run, and starts them otherwise.
 */
export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://localhost:3000',
    locale: 'nl-BE',
    timezoneId: 'Europe/Brussels',
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      command: 'node --env-file=../../deploy/.env dist/main.js',
      cwd: '../api',
      url: 'http://localhost:4000/health/ready',
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'node --env-file=../../deploy/.env dist/main.js',
      cwd: '../worker',
      url: 'http://localhost:4100/health/ready',
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'pnpm dev',
      url: 'http://localhost:3000/health',
      reuseExistingServer: !process.env.CI,
    },
  ],
});
