/**
 * Scenario: how long does a Durable Object state round trip take?
 *
 * The store is the Durable Object's only door to its state. Two
 * implementations exist:
 *
 *  - `MemoryGameStore` (`worker/src/game/store.ts`), used by the unit tests;
 *  - `DurableObjectGameStore`, the same interface over real Durable Object
 *    storage.
 *
 * This scenario measures the in-memory implementation, which is the *floor*:
 * it is what the storage costs before any platform latency is added. The
 * real Durable Object storage is measured separately, in the Workers
 * runtime, by `scenarios/store/durable-store.bench.mts`.
 *
 * The state used is a realistic one: a branch at the ply cap, a dozen
 * decision records and the twenty idempotency records the retention policy
 * keeps.
 */

import { MemoryGameStore } from '../../../../worker/src/game/store.js';
import { it } from 'vitest';

import { corpus } from '../../lib/corpus.mts';
import { realisticGameState } from '../../lib/game-state.mts';
import { measure } from '../../lib/measure.mts';
import { publishRecord } from '../../lib/writers.mts';

it('records the cost of a store round trip', async () => {
  const built = corpus();
  const line = built.lines.find((candidate) => candidate.id === 'history-398');
  if (line === undefined) {
    throw new Error('the corpus has no line "history-398"');
  }
  const state = realisticGameState(line);
  const store = new MemoryGameStore(state);

  const read = await measure({
    id: 'store.memory.read',
    title: 'Read the game state from the in-memory store',
    category: 'store',
    unit: 'ms',
    description:
      'Read the whole game state through `GameStore.read()` with the ' +
      'in-memory implementation (`MemoryGameStore`).',
    runtime: 'node',
    warmup: 500,
    samples: 600,
    budgetMs: 30000,
    notes: [
      'This is the floor: the same call against real Durable Object ' +
        'storage is measured in the Workers runtime.',
    ],
    meta: { plies: line.moves.length },
    run: async () => {
      await store.read();
    },
  });
  await publishRecord(read);

  const update = await measure({
    id: 'store.memory.update',
    title: 'Write the game state back to the in-memory store',
    category: 'store',
    unit: 'ms',
    description:
      'Read-modify-write the whole game state through `GameStore.update()` ' +
      'with the in-memory implementation.',
    runtime: 'node',
    warmup: 500,
    samples: 600,
    budgetMs: 30000,
    meta: { plies: line.moves.length },
    run: async () => {
      await store.update((current) => ({ next: current, result: current }));
    },
  });
  await publishRecord(update);

  const roundtrip = await measure({
    id: 'store.memory.roundtrip',
    title: 'Read and write the game state through the in-memory store',
    category: 'store',
    unit: 'ms',
    description:
      'One read followed by one write through the in-memory store: the shape ' +
      'of the two storage transactions the handler performs around a model ' +
      'turn (reserve, then commit).',
    runtime: 'node',
    warmup: 300,
    samples: 400,
    budgetMs: 30000,
    meta: { plies: line.moves.length },
    run: async () => {
      await store.read();
      await store.update((current) => ({ next: current, result: current }));
    },
  });
  await publishRecord(roundtrip);
});
