import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

/**
 * The `bench-api` project: the real Worker, in the real Workers runtime,
 * against the real Durable Objects.
 *
 * This is the same approach the integration suite takes
 * (`@cloudflare/vitest-plugin` + `SELF.fetch`), because a number measured
 * against a mock Durable Object would not describe the deployment.
 *
 * The provider is the **mock** adapter, so nothing is billed and nothing
 * leaves the machine.
 */

/**
 * The sink the scenarios publish their samples to.
 *
 * The Workers runtime cannot write files, so the samples are posted to the
 * runner instead. The runner passes the sink's address in the environment,
 * and a *binding* is the only way that address reaches the isolate: the
 * Workers runtime's `process.env` holds the Worker's bindings, not the
 * environment of the process that started it.
 */
const sink = process.env.JG_BENCH_SINK;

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
          ...(sink === undefined ? {} : { JG_BENCH_SINK: sink }),
        },
      },
    }),
  ],
  test: {
    name: 'bench-api',
    include: ['scripts/bench/scenarios/api/**/*.bench.mts'],
    testTimeout: 600_000,
    hookTimeout: 600_000,
    // The Workers runtime keeps its own isolate per test file; running files
    // sequentially keeps Durable Object state deterministic.
    fileParallelism: false,
  },
});
