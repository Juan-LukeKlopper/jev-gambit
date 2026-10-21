import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

/**
 * The `integration` and `security` projects, running inside the real Workers
 * runtime via Miniflare.
 *
 * Running against the actual runtime is the point: Durable Object semantics,
 * Web Crypto, and the `Request`/`Response` implementations are all different
 * from Node's, and a test suite that assumes Node would be lying.
 *
 * Both projects share this configuration because the Cloudflare plugin owns
 * the Vite pipeline; they are separated by their `include` globs in the
 * `projects` array of the root config.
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
    name: 'workers',
    environment: 'workers',
    include: ['tests/integration/**/*.test.ts', 'tests/security/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // The Workers runtime keeps its own isolate per test file; running files
    // sequentially keeps Durable Object state deterministic.
    fileParallelism: false,
  },
});
