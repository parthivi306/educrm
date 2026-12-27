import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', include: ['tests/unit/**/*.test.ts'], environment: 'node' } },
      {
        // Runs inside the real Workers runtime with a real SQLite Durable Object.
        plugins: [
          cloudflareTest({
            wrangler: { configPath: './wrangler.jsonc' },
            miniflare: {
              bindings: {
                MODE: 'demo',
                SURFACE: 'both',
                MASTER_KEY: 'dGVzdC1vbmx5LW1hc3Rlci1rZXktMDEyMzQ1Njc4OWFiY2RlZg==',
                STAFF_ORIGIN: 'https://staff.test',
                STUDENT_ORIGIN: 'https://student.test',
              },
            },
          }),
        ],
        test: { name: 'api', include: ['tests/api/**/*.test.ts'], setupFiles: ['./tests/api/plans.ts'], testTimeout: 20_000 },
      },
    ],
  },
});
