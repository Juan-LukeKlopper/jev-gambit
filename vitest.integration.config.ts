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
        // A test-only session-signing key.
        //
        // `STATE_SIGNING_KEY` is a production *secret* and is deliberately not
        // present in any test environment, but the Worker refuses to mint
        // session tokens without one. This value is used only by the test
        // runner, is never a credential for anything, and grants access to
        // nothing outside the ephemeral Miniflare runtime.
        bindings: {
          STATE_SIGNING_KEY: 'd701e8128c8a8ca5271517b8e284d5227d59346b55366822070c052aedd31522',
        },
      },
    }),
  ],
  test: {
    name: 'integration',
    // No `environment` option: the Cloudflare Workers pool always runs the
    // tests inside an environment that provides the Workers runtime APIs, and
    // `@cloudflare/vitest-plugin@1.4` refuses to start when one is set.
    include: ['tests/integration/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // The Workers runtime keeps its own isolate per test file; running files
    // sequentially keeps Durable Object state deterministic.
    fileParallelism: false,
  },
});
