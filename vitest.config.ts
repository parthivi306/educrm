import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

/** The real Workers runtime with a real SQLite Durable Object. */
const runtime = (settings: Record<string, string>) =>
  cloudflareTest({
    wrangler: { configPath: './wrangler.jsonc' },
    miniflare: {
      bindings: { SURFACE: 'both', MASTER_KEY: 'dGVzdC1vbmx5LW1hc3Rlci1rZXktMDEyMzQ1Njc4OWFiY2RlZg==', STAFF_ORIGIN: 'https://staff.test', STUDENT_ORIGIN: 'https://student.test', ...settings },
    },
  });

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', include: ['tests/unit/**/*.test.ts'], environment: 'node' } },
      {
        plugins: [runtime({ MODE: 'demo' })],
        test: { name: 'api', include: ['tests/api/**/*.test.ts'], setupFiles: ['./tests/api/plans.ts'], testTimeout: 20_000 },
      },
      {
        // The same program with the settings of a real office.
        plugins: [runtime({ MODE: 'office', SETUP_CODE: 'only-for-tests-0123456789abcdef' })],
        test: { name: 'office', include: ['tests/office/**/*.test.ts'], setupFiles: ['./tests/api/plans.ts'], testTimeout: 20_000 },
      },
    ],
  },
});
