/**
 * Scenario: how long does a provider request take?
 *
 * The provider call is the only outbound, billable request the application
 * makes. It is measured here against the **mock** adapter
 * (`worker/src/providers/mock.ts`), which is deterministic, makes no network
 * call and is not billable - so the measurement costs nothing and spends
 * nothing.
 *
 * The mock adapter is *not* a proxy for a real provider's latency: a real
 * provider's answer is dominated by the network and by the model. What the
 * mock measures is the part of the turn the server owns - the shape of the
 * request the server builds, the size of the candidate set it sends, and
 * the work it does with the answer. That number belongs to the application,
 * not to the provider, and it is reported separately from the end-to-end
 * application latency for exactly that reason.
 *
 * The adapter's telemetry line (`console.info`) is replaced by a counter
 * during the measurement, so that the reported number is the adapter's
 * *work* and not the cost of writing to the test runner's output. The
 * end-to-end metric in `scenarios/api/api-round-trip.bench.mts` includes
 * the real telemetry cost.
 */

import { createGame } from '../../../../packages/chess-core/src/index.js';
import { createMockAdapter } from '../../../../worker/src/providers/mock.js';
import { it } from 'vitest';

import { corpus } from '../../lib/corpus.mts';
import { measure } from '../../lib/measure.mts';
import { countTelemetry } from '../../lib/telemetry.mts';
import { publishRecord } from '../../lib/writers.mts';

it('records the cost of a mock provider request', async () => {
  const built = corpus();
  const adapter = createMockAdapter();

  for (const id of ['middlegame', 'kiwipete', 'max-legal-moves']) {
    const position = built.positions.find((candidate) => candidate.id === id);
    if (position === undefined) {
      throw new Error(`the corpus has no position "${id}"`);
    }
    const game = createGame(position.fen);
    const input = {
      position: game.decisionState(),
      legalMoves: game.legalMoves(),
    };
    const context = {
      requestId: 'bench-request',
      signal: new AbortController().signal,
      timeoutMs: 8000,
      model: 'mock-deterministic',
    };

    const measured = await countTelemetry(async () => {
      const record = await measure({
        id: `provider.mock.decide-move.${id}`,
        title: `Ask the mock provider for a move in "${id}"`,
        category: 'provider',
        unit: 'ms',
        description:
          'One `decideMove()` call against the deterministic mock adapter ' +
          '(`worker/src/providers/mock.ts`), with the candidate set the ' +
          'server would really offer.',
        runtime: 'node',
        warmup: 100,
        samples: 400,
        budgetMs: 30000,
        notes: [
          `The candidate set holds ${input.legalMoves.length} move(s).`,
          'The mock adapter makes no network call and is not billable; this ' +
            'is the cost of the server-side work around a provider call, not ' +
            'the cost of a real model.',
        ],
        meta: {
          corpusPosition: id,
          candidateCount: input.legalMoves.length,
          provider: 'mock',
          model: 'mock-deterministic',
        },
        run: async () => {
          await adapter.decideMove(input, context);
        },
      });
      return record;
    });
    await publishRecord({
      ...measured.result,
      notes: [
        ...measured.result.notes,
        `The adapter wrote ${measured.lines} telemetry line(s) during the ` +
          'measurement; they were counted instead of printed, so the ' +
          'reported number excludes the cost of writing them.',
      ],
      meta: { ...measured.result.meta, telemetryLines: measured.lines },
    });
  }
});

it('records the cost of a mock provider request with eight requests in flight', async () => {
  const built = corpus();
  const position = built.positions.find((candidate) => candidate.id === 'middlegame');
  if (position === undefined) {
    throw new Error('the corpus has no position "middlegame"');
  }
  const adapter = createMockAdapter();
  const game = createGame(position.fen);
  const input = {
    position: game.decisionState(),
    legalMoves: game.legalMoves(),
  };
  const context = {
    requestId: 'bench-request',
    signal: new AbortController().signal,
    timeoutMs: 8000,
    model: 'mock-deterministic',
  };

  const measured = await countTelemetry(async () => {
    const record = await measure({
      id: 'provider.mock.decide-move.middlegame.concurrency-8',
      title: 'Ask the mock provider for a move, eight in flight',
      category: 'provider',
      unit: 'ms',
      description:
        'Eight concurrent `decideMove()` calls against the mock adapter. The ' +
        'sample is the mean of the eight.',
      runtime: 'node',
      concurrency: 8,
      warmup: 50,
      samples: 200,
      budgetMs: 30000,
      meta: { corpusPosition: position.id, candidateCount: input.legalMoves.length },
      run: async () => {
        await adapter.decideMove(input, context);
      },
    });
    return record;
  });
  await publishRecord({
    ...measured.result,
    notes: [
      ...measured.result.notes,
      `The adapter wrote ${measured.lines} telemetry line(s) during the ` +
        'measurement; they were counted instead of printed.',
    ],
    meta: { ...measured.result.meta, telemetryLines: measured.lines },
  });
});
