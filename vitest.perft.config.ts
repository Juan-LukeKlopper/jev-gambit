import { defineConfig } from 'vitest/config';

/**
 * The `perft` project: deep perft reference validation.
 *
 * Perft at depth four across the six standard reference positions takes tens
 * of minutes, because it deliberately drives the package's public API — the
 * same code path the server uses — rather than the engine's internal move
 * generator. That is slow on purpose: it is a validation exercise, not a
 * per-commit gate.
 *
 * The fast subset (depth one to two everywhere, depth three on two
 * positions) lives in the `unit` project and runs on every commit.
 *
 * Run this suite with `pnpm test:perft`.
 */
export default defineConfig({
  test: {
    name: 'perft',
    environment: 'node',
    include: ['packages/chess-core/tests/perft.deep.test.ts'],
    testTimeout: 120 * 60 * 1000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
