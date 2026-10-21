import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

/**
 * The `integration` project: the real Worker, in the real Workers runtime,
 * against the real Durable Object.
 *
 * Running against the actual runtime is the point: Durable Object semantics,
 * Web Crypto, and the `Request`/`Response` implementations all differ from
 * Node's, and a suite that assumed Node would be lying.
 */
export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './worker/wrangler.jsonc' },
      miniflare: {
        compatibilityFlags: ['nodejs_compat'],
        compatibilityDate: '2026-10-01',
      },
    }),
  ],
  test: {
    name: 'integration',
    environment: 'workers',
    include: ['tests/integration/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // The Workers runtime keeps its own isolate per test file; running files
    // sequentially keeps Durable Object state deterministic.
    fileParallelism: false,
  },
});
