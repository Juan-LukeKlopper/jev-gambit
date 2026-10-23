import { defineConfig } from 'vitest/config';

/**
 * The `oracle` project: differential verification of the rules engine
 * against python-chess (CHESS-P2-008).
 *
 * Every test in this project spawns one python process (`scripts/oracle/oracle.py`)
 * and asserts legal-move sets, resulting positions, perft counts and
 * repetition claims against python-chess ground truth. It runs with:
 *
 *     pnpm exec vitest run --config vitest.oracle.config.ts
 *
 * `REQUIRE_ORACLE=1` turns a missing python/chess install into a hard
 * failure instead of an explicit `skipped-oracle-missing` skip.
 *
 * Deep perft (depth ≥ 4 exhaustive) stays out of here on policy: it is a
 * separately scheduled heavyweight job (see vitest.perft.config.ts).
 */
export default defineConfig({
  test: {
    name: 'oracle',
    environment: 'node',
    include: ['scripts/oracle/**/*.test.ts'],
    testTimeout: 120_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
