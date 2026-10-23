import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

/**
 * The `bench-store` project: the store, against real Durable Object
 * storage.
 *
 * The application's `GameSession` object answers requests; it does not
 * expose its storage. The benchmark therefore drives its own object
 * (`scripts/bench/bench/bench-do.mts`), which uses the application's own
 * `DurableObjectGameStore` — the same class the game object uses — and
 * nothing else.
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
      wrangler: { configPath: './scripts/bench/bench/wrangler.bench.jsonc' },
      miniflare: {
        compatibilityFlags: ['nodejs_compat'],
        compatibilityDate: '2026-10-01',
        bindings: sink === undefined ? {} : { JG_BENCH_SINK: sink },
      },
    }),
  ],
  test: {
    name: 'bench-store',
    include: ['scripts/bench/scenarios/store/**/*.bench.mts'],
    testTimeout: 300_000,
    hookTimeout: 300_000,
    fileParallelism: false,
  },
});
