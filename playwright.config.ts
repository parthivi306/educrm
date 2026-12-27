import { defineConfig } from '@playwright/test';
import { FRESH } from './tests/e2e/office.ts';

const chrome = { channel: 'chrome', launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] } };

/** BASE_URL points these at a deployed site. Without it they start and use the app on this computer. */
const live = process.env['BASE_URL'];

export default defineConfig({
  testDir: 'tests/e2e',
  // Each test opens a workspace of its own, so they run side by side. Three also fit on a laptop that has other things open.
  fullyParallel: true,
  workers: 3,
  // The longest one looks at every page in three sizes and takes over a minute in Firefox.
  timeout: 240_000,
  expect: { timeout: live ? 15_000 : 8_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  outputDir: 'test-results',
  use: {
    baseURL: live ?? 'http://localhost:8787',
    actionTimeout: live ? 15_000 : 8_000,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  // Both get a made-up camera and microphone, so calls carry real audio and video without a person.
  projects: [
    { name: 'chrome', testIgnore: /cost/, use: chrome },
    // Counts every request. Refreshes close together are merged, and a busy computer spreads them out, so this one runs last and alone.
    { name: 'cost', testMatch: /cost/, dependencies: live ? [] : ['chrome'], use: chrome },
    { name: 'firefox', testIgnore: /cost/, use: { browserName: 'firefox', launchOptions: { firefoxUserPrefs: { 'media.navigator.streams.fake': true, 'media.navigator.permission.disabled': true } } } },
  ],
  // One after the other: the second uses what the first has built.
  ...(live
    ? {}
    : {
        webServer: [
          { command: 'npm start', url: 'http://localhost:8787', reuseExistingServer: true, timeout: 120_000 },
          { command: 'node scripts/dev.mjs --office --fresh', url: `${FRESH.url}/api/config`, env: { PORT: new URL(FRESH.url).port, SETUP_CODE: FRESH.code }, timeout: 60_000 },
        ],
      }),
});
