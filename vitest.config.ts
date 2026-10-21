import { defineConfig } from 'vitest/config';

/**
 * Root Vitest configuration.
 *
 * The suite is split into projects so that each gate can run exactly the
 * checks it should, and so that a slow or credential-dependent suite can
 * never silently join (or silently leave) a release gate.
 *
 *   unit        – pure logic: chess rules, contracts, provider adapters.
 *                 Runs on Node. Fast. Part of `pnpm check`.
 *   integration – the real Worker, in the real Workers runtime, against the
 *                 real Durable Object. Part of `pnpm check`.
 *   security    – attack and abuse tests against the real Worker.
 *                 Part of `pnpm check`.
 *   live        – real provider calls. Requires credentials. NOT part of
 *                 `pnpm check`; run explicitly with `pnpm test:live`.
 *   perft       – deep perft reference validation. Slow (tens of minutes).
 *                 NOT part of `pnpm check`; run explicitly with
 *                 `pnpm test:perft`.
 */
export default defineConfig({
  test: {
    projects: [
      './vitest.unit.config.ts',
      './vitest.integration.config.ts',
      './vitest.security.config.ts',
      './vitest.live.config.ts',
      './vitest.perft.config.ts',
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'json-summary', 'html', 'lcov'],
      reportsDirectory: 'coverage',
      include: [
        'packages/contracts/src/**/*.ts',
        'packages/chess-core/src/**/*.ts',
        'worker/src/**/*.ts',
        'apps/web/src/**/*.{ts,tsx}',
      ],
      exclude: [
        '**/*.d.ts',
        '**/index.ts',
        'apps/web/src/main.ts',
        '**/*.config.ts',
        'worker/src/providers/fixtures/**',
        'worker/src/providers/__tests__/**',
      ],
      thresholds: {
        // The rules engine is the product's correctness core.
        'packages/chess-core/src/**/*.ts': {
          branches: 95,
          functions: 95,
          lines: 95,
          statements: 95,
        },
        // The shared contract seam.
        'packages/contracts/src/**/*.ts': {
          branches: 95,
          functions: 95,
          lines: 95,
          statements: 95,
        },
        // Security-sensitive logic.
        'worker/src/security/**/*.ts': {
          branches: 90,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        // Provider adapters: wire-format translation and validation.
        'worker/src/providers/**/*.ts': {
          branches: 90,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        // Remaining server-side business logic.
        'worker/src/**/*.ts': {
          lines: 85,
        },
        // Remaining client-side business logic.
        'apps/web/src/**/*.ts': {
          lines: 85,
        },
      },
    },
  },
});
