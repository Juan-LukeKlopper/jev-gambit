import { defineConfig } from 'vitest/config';

/**
 * The `live` project: tests that make real, billable provider calls.
 *
 * These are NOT part of `pnpm check` and NOT part of any release gate. They
 * are skipped entirely unless the relevant credential is present, so a
 * contributor without keys gets a clean, honest skip rather than a failure
 * or a silent pass.
 */
export default defineConfig({
  test: {
    name: 'live',
    environment: 'node',
    include: ['tests/live/**/*.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 30_000,
  },
});
