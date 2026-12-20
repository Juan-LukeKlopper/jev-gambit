import { defineConfig } from 'vitest/config';

/**
 * The `unit` project: pure logic that needs no platform runtime.
 *
 * Everything here runs on Node and must stay fast enough to run on every
 * commit. The deep perft suite is deliberately excluded - it lives in the
 * `perft` project and is run on demand.
 */
export default defineConfig({
  test: {
    name: 'unit',
    environment: 'node',
    globals: false,
    include: [
      'packages/contracts/src/**/*.test.ts',
      'packages/chess-core/src/**/*.test.ts',
      'packages/chess-core/tests/**/*.test.ts',
      'worker/src/**/*.test.ts',
      'worker/src/**/__tests__/**/*.test.ts',
      'apps/web/src/**/*.test.ts',
    ],
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      // Deep perft is slow; it runs in the dedicated `perft` project.
      'packages/chess-core/tests/perft.deep.test.ts',
    ],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
