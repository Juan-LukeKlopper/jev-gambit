/**
 * Scenario: how long does a real Durable Object store round trip take?
 *
 * The numbers here come from the application's own
 * `DurableObjectGameStore` (`worker/src/game/store.ts`) running against real
 * Durable Object storage in the real Workers runtime. The object the
 * benchmark drives (`scripts/bench/bench/bench-do.mts`) does nothing but
 * read and write that store.
 *
 * Two numbers are reported for every operation, and they are different:
 *
 *  - the **round trip**, which is what the harness times: the request that
 *    reaches the object, the storage operation, and the response that comes
 *    back;
 *  - the **in-object time**, which the object measures itself: the storage
 *    operation alone, without the request that reached it.
 *
 * The difference between them is the cost of reaching the object. Both are
 * recorded, so the reader does not have to guess which one a number is.
 *
 * The Workers runtime's `performance.now()` has a resolution of one
 * millisecond, and a single storage operation takes a fraction of one, so
 * every sample is the mean of a batch of operations. The batch size is
 * recorded with the samples.
 */

import { env } from 'cloudflare:test';
import { it } from 'vitest';

import { measure } from '../../lib/measure.mts';
import { publishRecord } from '../../lib/writers.mts';

/** How many operations one sample covers. */
const BATCH = 50;

/** The measured object's binding. */
interface BenchNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): BenchStub;
}

/** The Durable Object the benchmark drives. */
interface BenchStub {
  fetch(input: string): Promise<Response>;
}

function benchStub(): BenchStub {
  const namespace = env.BENCH_STORE as BenchNamespace | undefined;
  if (namespace === undefined) {
    throw new Error('the BENCH_STORE binding is missing');
  }
  return namespace.get(namespace.idFromName('bench'));
}

/** The shape the bench object answers with. */
interface BenchAnswer {
  readonly operation: string;
  readonly totalMs: number;
  readonly perOpMs: number;
  readonly operations: number;
}

async function ask(path: string, operations: number): Promise<BenchAnswer> {
  const response = await benchStub().fetch(`https://bench.internal${path}?k=${operations}`);
  const body = await response.json<BenchAnswer>();
  return body;
}

it('records the cost of the real Durable Object store round trip', async () => {
  await ask('/seed', 1);

  let readInside = 0;
  const read = await measure({
    id: 'store.durable.read',
    title: 'Read the game state from real Durable Object storage',
    category: 'store',
    unit: 'ms',
    description:
      'One `GameStore.read()` against real Durable Object storage, timed ' +
      'from the caller: the request that reaches the object, the storage ' +
      'read and the response that comes back. Each sample is the mean of 50 ' +
      'round trips.',
    runtime: 'workers',
    batchSize: BATCH,
    warmup: 2,
    samples: 20,
    budgetMs: 30000,
    notes: [
      'The Workers runtime\'s clock has a resolution of one millisecond, so ' +
        'a single read cannot be timed: each sample is the mean of a batch.',
      'The object measures its own storage time as well; the difference ' +
        'between the two is the cost of reaching the object.',
    ],
    meta: { batchSize: BATCH, storage: 'Durable Object storage (SQLite-backed)' },
    run: async () => {
      const answer = await ask('/read', BATCH);
      if (answer.operations !== BATCH) {
        throw new Error('the bench object did not run the requested batch');
      }
      readInside = answer.perOpMs;
    },
  });
  await publishRecord({
    ...read,
    notes: [
      ...read.notes,
      `The object measured its own storage time at ${readInside.toFixed(4)} ms per read, ` +
        `against the ${read.sampleCount}-sample round trip above.`,
    ],
    meta: { ...read.meta, inObjectMsPerOperation: readInside },
  });

  let writeInside = 0;
  const write = await measure({
    id: 'store.durable.write',
    title: 'Write the game state to real Durable Object storage',
    category: 'store',
    unit: 'ms',
    description:
      'One `GameStore.update()` against real Durable Object storage, timed ' +
      'from the caller. Each sample is the mean of 50 round trips.',
    runtime: 'workers',
    batchSize: BATCH,
    warmup: 2,
    samples: 20,
    budgetMs: 30000,
    notes: [
      'The state written is a realistic one: a 400-ply branch, twelve ' +
        'decision records and twenty idempotency records.',
    ],
    meta: { batchSize: BATCH, storage: 'Durable Object storage (SQLite-backed)' },
    run: async () => {
      const answer = await ask('/write', BATCH);
      if (answer.operations !== BATCH) {
        throw new Error('the bench object did not run the requested batch');
      }
      writeInside = answer.perOpMs;
    },
  });
  await publishRecord({
    ...write,
    notes: [
      ...write.notes,
      `The object measured its own storage time at ${writeInside.toFixed(4)} ms per write, ` +
        `against the ${write.sampleCount}-sample round trip above.`,
    ],
    meta: { ...write.meta, inObjectMsPerOperation: writeInside },
  });

  let roundtripInside = 0;
  const roundtrip = await measure({
    id: 'store.durable.roundtrip',
    title: 'Read and write the game state in real Durable Object storage',
    category: 'store',
    unit: 'ms',
    description:
      'One read followed by one write against real Durable Object storage, ' +
      'timed from the caller. Each sample is the mean of 50 round trips.',
    runtime: 'workers',
    batchSize: BATCH,
    warmup: 2,
    samples: 20,
    budgetMs: 30000,
    meta: { batchSize: BATCH, storage: 'Durable Object storage (SQLite-backed)' },
    run: async () => {
      const answer = await ask('/roundtrip', BATCH);
      if (answer.operations !== BATCH) {
        throw new Error('the bench object did not run the requested batch');
      }
      roundtripInside = answer.perOpMs;
    },
  });
  await publishRecord({
    ...roundtrip,
    notes: [
      ...roundtrip.notes,
      `The object measured its own storage time at ${roundtripInside.toFixed(4)} ms per pair, ` +
        `against the ${roundtrip.sampleCount}-sample round trip above.`,
    ],
    meta: { ...roundtrip.meta, inObjectMsPerOperation: roundtripInside },
  });
});
