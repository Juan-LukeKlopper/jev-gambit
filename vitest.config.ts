import { defineConfig } from 'vitest/config';

/**
 * Root Vitest configuration.
 *
 * The suite is split into projects so that each gate can run exactly the
 * checks it should.
 *
 *   unit        — pure logic: chess rules, contracts, provider adapters.
 *                  Runs on Node. Fast. Part of `pnpm check`.
 *   integration — the real Worker, in the real Workers runtime, against the
 *                  real Durable Object. Part of `pnpm check`.
 *   security    — attack and abuse tests against the real Worker.
 *                  Part of `pnpm check`.
 *   oracle      — differential verification of the rules engine against
 *                  python-chess (CHESS-P2-008). Part of `pnpm check`. Needs
 *                  `python-chess` installed; without it the suite reports an
 *                  explicit `skipped-oracle-missing` skip, and
 *                  `REQUIRE_ORACLE=1` turns that into a hard failure.
 *
 * Two suites are deliberately **not** in this list, and are reached only by
 * naming their own config explicitly:
 *
 *   live        — makes real, billable provider calls. Run with
 *                  `pnpm test:live` (`vitest run --config vitest.live.config.ts`).
 *   perft       — the deep perft reference validation, tens of minutes. Run
 *                  with `pnpm test:perft` (`vitest run --config vitest.perft.config.ts`).
 *
 * A bare `vitest run` must therefore never spend money and never take half an
 * hour.
 */
export default defineConfig({
  test: {
    projects: [
      './vitest.unit.config.ts',
      './vitest.integration.config.ts',
      './vitest.security.config.ts',
      './vitest.oracle.config.ts',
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
        // The application controller and the Phaser renderer need a canvas,
        // a game loop and a live DOM, so they cannot be unit tested. They
        // are driven by the end-to-end suite, in a real browser, against the
        // real application.
        'apps/web/src/app.ts',
        'apps/web/src/game/board.ts',
        'apps/web/src/game/input.ts',
        'apps/web/src/game/pieces.ts',
        'apps/web/src/game/glyphs.ts',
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
