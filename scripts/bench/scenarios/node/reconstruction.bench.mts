/**
 * Scenario: how long does it take to rebuild a position from a move list?
 *
 * This is the server's central cost. The Durable Object stores the *line*,
 * not the position, so every read of a game - every state request, every
 * turn - replays the line from the start. The cost therefore grows with the
 * length of the game, and the length of the game is bounded by
 * `MAX_GAME_PLIES` (400).
 *
 * The measurement is the whole `replayGame()` call: the engine is built, the
 * move list is applied and the repetition ledger is rebuilt.
 */

import { replayGame } from '../../../../packages/chess-core/src/index.js';
import { it } from 'vitest';

import { corpus } from '../../lib/corpus.mts';
import { measure } from '../../lib/measure.mts';
import { publishRecord } from '../../lib/writers.mts';

it('records the cost of reconstructing every corpus line', async () => {
  const built = corpus();

  for (const line of built.lines) {
    const record = await measure({
      id: `rules.replay.${line.id}`,
      title: `Reconstruct a ${line.moves.length}-ply line (${line.id})`,
      category: 'rules.reconstruction',
      unit: 'ms',
      description:
        `Replay the ${line.moves.length}-ply line "${line.id}" into a position ` +
        'with `replayGame()` from `packages/chess-core/src/game.ts`.',
      runtime: 'node',
      warmup: 10,
      samples: 120,
      budgetMs: 30000,
      notes: [
        `The line was generated from seed ${line.seed} and contains ${line.captures} capture(s); ` +
          `its final position has a halfmove clock of ${line.halfmoveClock}.`,
      ],
      meta: {
        corpusLine: line.id,
        plies: line.moves.length,
        seed: line.seed,
        captures: line.captures,
        finalFen: line.finalFen,
        startFen: line.startFen,
      },
      run: () => {
        replayGame(line.startFen, line.moves);
      },
    });
    await publishRecord(record);
  }
});

it('records the cost of reconstructing a long line with eight requests in flight', async () => {
  const built = corpus();
  const line = built.lines.find((candidate) => candidate.id === 'history-100');
  if (line === undefined) {
    throw new Error('the corpus has no "history-100" line');
  }

  const record = await measure({
    id: 'rules.replay.history-100.concurrency-8',
    title: 'Reconstruct a 100-ply line, eight in flight',
    category: 'rules.reconstruction',
    unit: 'ms',
    description:
      'Eight concurrent `replayGame()` calls on the 100-ply line. The sample ' +
      'is the mean of the eight, so it includes the queueing delay the eighth ' +
      'request waits behind the other seven: Node runs one piece of ' +
      'JavaScript at a time, so eight in flight means eight times the work, ' +
      'not eight times the speed.',
    runtime: 'node',
    concurrency: 8,
    warmup: 5,
    samples: 120,
    budgetMs: 30000,
    notes: [
      'The concurrency is real but not parallel: a single Node process cannot ' +
        'run two replays at the same instant.',
      'The 100-ply line is used here rather than the 398-ply one because a ' +
        'wave of eight 398-ply replays costs about eleven seconds, and a ' +
        'sample count that small could not support a percentile. The ' +
        '398-ply line is measured at one request in flight, where its cost ' +
        'is the point.',
    ],
    meta: { corpusLine: line.id, plies: line.moves.length },
    run: () => {
      replayGame(line.startFen, line.moves);
    },
  });
  await publishRecord(record);
});
