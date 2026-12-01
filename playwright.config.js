import { defineConfig, devices } from '@playwright/test';
import { E2E_ORIGIN, E2E_PORT } from './tests/e2e/helpers/origin.js';

export default defineConfig({
  testDir: './tests/e2e',
  outputDir: './output/playwright/results',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  // The responsive matrix creates several isolated browser contexts per test.
  // Keep local verification aligned with CI so those context-heavy cases do
  // not contend until their per-test timeout on smaller developer machines.
  workers: 2,
  reporter: [
    ['list'],
    ['html', { outputFolder: 'output/playwright/report', open: 'never' }]
  ],
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: E2E_ORIGIN,
    channel: 'chrome',
    colorScheme: 'light',
    locale: 'es-MX',
    serviceWorkers: 'block',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
    ...devices['Desktop Chrome']
  },
  webServer: {
    command: `npm run build && node scripts/serve-dist.mjs ${E2E_PORT}`,
    url: E2E_ORIGIN,
    reuseExistingServer: process.env.MINITIEND_AI_REUSE_E2E_SERVER === '1',
    timeout: 120_000
  }
});
