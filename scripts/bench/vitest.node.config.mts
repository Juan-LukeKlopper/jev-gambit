import { defineConfig } from 'vitest/config';

/**
 * The `bench-node` project: the scenarios that need no platform runtime.
 *
 * Everything here runs on Node, against the same source the Worker ships.
 * The scenarios are deliberately *not* tests: they measure, and they write
 * their raw samples into the run directory the runner prepared.
 *
 * The run directory arrives in `JG_BENCH_DIR`; without it the scenarios
 * refuse to run rather than writing somewhere unexpected.
 */
export default defineConfig({
  test: {
    name: 'bench-node',
    environment: 'node',
    globals: false,
    include: ['scripts/bench/scenarios/node/**/*.bench.mts'],
    testTimeout: 300_000,
    hookTimeout: 300_000,
    // The scenarios are CPU-bound and share one machine: running the files
    // in parallel would make them compete for the same cores and the
    // numbers would depend on which file happened to run when.
    fileParallelism: false,
    sequence: { concurrent: false },
    // The files share one process on purpose. The corpus is built once and
    // then cached for the life of the process; with the default isolation
    // every file would rebuild it, which costs about half a minute each
    // time and would put a large, unrelated allocation burst in front of
    // whichever metric happened to be measured first.
    pool: 'forks',
    isolate: false,
  },
});
