/**
 * Scenario: how long does it take to enumerate the legal moves of a position?
 *
 * The candidate set is what the model is offered and what the server
 * validates a move against, so it is on the hot path of every turn.
 *
 * Two things are measured, and they are not the same:
 *
 *  - the **cold** enumeration: a fresh position, whose move list has never
 *    been generated, so the engine's generator runs;
 *  - the **cached** enumeration: the same position asked a second time,
 *    which the rules layer answers from its cache (`legalMoveList` in
 *    `packages/chess-core/src/game.ts`, keyed by the position hash).
 *
 * The construction of the position happens *outside* the timed region, so
 * what is reported is the enumeration and not the setup.
 */

import { createGame } from '../../../../packages/chess-core/src/index.js';
import { it } from 'vitest';

import { corpus } from '../../lib/corpus.mts';
import { WorkRing } from '../../lib/concurrency.mts';
import { measure } from '../../lib/measure.mts';
import { publishRecord } from '../../lib/writers.mts';

const POSITION_IDS = ['start', 'middlegame', 'kiwipete', 'max-legal-moves', 'endgame-kq'] as const;

it('records the cost of enumerating legal moves', async () => {
  const built = corpus();

  for (const id of POSITION_IDS) {
    const position = built.positions.find((candidate) => candidate.id === id);
    if (position === undefined) {
      throw new Error(`the corpus has no position "${id}"`);
    }

    let game = createGame(position.fen);

    const cold = await measure({
      id: `rules.legal-moves.${id}`,
      title: `Enumerate the legal moves of "${id}" (cold)`,
      category: 'rules.legal-moves',
      unit: 'ms',
      description:
        `Enumerate the legal moves of the "${id}" position with a freshly built ` +
        'game, so the engine\'s move generator runs and the rules layer\'s ' +
        'cache is cold.',
      runtime: 'node',
      warmup: 50,
      samples: 300,
      budgetMs: 30000,
      notes: [
        `The position offers ${position.legalMoveCount} legal moves.`,
        'The position itself is built outside the timed region; only the ' +
          'enumeration is measured.',
      ],
      meta: {
        corpusPosition: id,
        fen: position.fen,
        legalMoveCount: position.legalMoveCount,
      },
      prepare: () => {
        game = createGame(position.fen);
      },
      run: () => {
        game.legalMoves();
      },
    });
    await publishRecord(cold);

    const warmGame = createGame(position.fen);
    warmGame.legalMoves();

    const warm = await measure({
      id: `rules.legal-moves.${id}.cached`,
      title: `Enumerate the legal moves of "${id}" (cached)`,
      category: 'rules.legal-moves',
      unit: 'ms',
      description:
        `Enumerate the legal moves of the "${id}" position a second time, so ` +
        'the rules layer answers from its hash-keyed cache.',
      runtime: 'node',
      warmup: 50,
      samples: 300,
      budgetMs: 30000,
      notes: ['The cache is keyed by the position hash, so this is a map lookup.'],
      meta: { corpusPosition: id, fen: position.fen },
      run: () => {
        warmGame.legalMoves();
      },
    });
    await publishRecord(warm);
  }
});

it('records the cost of enumerating legal moves with eight requests in flight', async () => {
  const built = corpus();
  const position = built.positions.find((candidate) => candidate.id === 'kiwipete');
  if (position === undefined) {
    throw new Error('the corpus has no position "kiwipete"');
  }
  const games = Array.from({ length: 8 }, () => createGame(position.fen));
  const ring = new WorkRing(games);

  const record = await measure({
    id: 'rules.legal-moves.kiwipete.concurrency-8',
    title: 'Enumerate the legal moves of "kiwipete", eight in flight',
    category: 'rules.legal-moves',
    unit: 'ms',
    description:
      'Eight concurrent cold enumerations of the highest-mobility position in ' +
      'the corpus. Each of the eight works on its own freshly built position, ' +
      'so no enumeration is answered from a cache. The sample is the mean of ' +
      'the eight.',
    runtime: 'node',
    concurrency: 8,
    warmup: 20,
    samples: 120,
    budgetMs: 30000,
    notes: [
      'Node runs one piece of JavaScript at a time, so the eight are ' +
        'interleaved, not parallel; the sample includes the queueing delay.',
    ],
    meta: { corpusPosition: position.id, legalMoveCount: position.legalMoveCount },
    prepare: () => {
      for (let index = 0; index < games.length; index += 1) {
        games[index] = createGame(position.fen);
      }
      ring.reset();
    },
    run: () => {
      ring.next().legalMoves();
    },
  });
  await publishRecord(record);
});
