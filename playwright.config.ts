import { defineConfig } from '@playwright/test';

/** BASE_URL points these at a deployed site. Without it they start and use the app on this computer. */
const live = process.env['BASE_URL'];

export default defineConfig({
  testDir: 'tests/e2e',
  // Each test opens a workspace of its own, so they run side by side.
  fullyParallel: true,
  workers: 4,
  timeout: 90_000,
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
    { name: 'chrome', use: { channel: 'chrome', launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] } } },
    { name: 'firefox', use: { browserName: 'firefox', launchOptions: { firefoxUserPrefs: { 'media.navigator.streams.fake': true, 'media.navigator.permission.disabled': true } } } },
  ],
  ...(live ? {} : { webServer: { command: 'npm start', url: 'http://localhost:8787', reuseExistingServer: true, timeout: 120_000 } }),
});
