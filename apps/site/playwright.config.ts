import { defineConfig, devices } from '@playwright/test';

/** Looks at the built website, the way a visitor gets it. */
export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  use: { baseURL: 'http://localhost:3201', locale: 'nl-BE', screenshot: 'only-on-failure' },
  projects: [
    { name: 'computer', use: { ...devices['Desktop Chrome'] } },
    { name: 'telefoon', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: 'pnpm build && pnpm vite preview --port 3201 --strictPort',
    url: 'http://localhost:3201',
    reuseExistingServer: !process.env.CI,
  },
});
