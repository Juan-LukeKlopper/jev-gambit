/**
 * Scenario: how long does it take to work out the status of a position?
 *
 * The status is the answer to "is the game over, and if so how, and can a
 * draw be claimed?". The handler asks for it on every turn, and the response
 * carries it to the browser.
 *
 * The status computation is not one check: `computeStatus` in
 * `packages/chess-core/src/status.ts` calls the engine's `isCheckmate()`,
 * `isStalemate()` and `isInsufficientMaterial()` — each of which generates
 * the moves of the position — and then reads the halfmove clock out of a
 * freshly rendered FEN. The repetition count comes from the ledger, which
 * is a map lookup.
 *
 * The positions are chosen so that each branch of the status computation is
 * exercised: an ordinary middlegame, a sparse endgame, a stalemate, a
 * checkmate and a dead position.
 */

import { createGame } from '../../../../packages/chess-core/src/index.js';
import { it } from 'vitest';

import { corpus } from '../../lib/corpus.mts';
import { WorkRing } from '../../lib/concurrency.mts';
import { measure } from '../../lib/measure.mts';
import { publishRecord } from '../../lib/writers.mts';

const POSITION_IDS = [
  'start',
  'middlegame',
  'endgame-kq',
  'endgame-lucena',
  'stalemate',
  'checkmate-fools-mate',
  'insufficient-material',
] as const;

/**
 * A sink for the measured value.
 *
 * The status is a getter, so reading it has to be written as a statement
 * that uses the result; the sink keeps the read from being optimised away
 * without adding a comparison to the timed region.
 */
let sink: unknown;

it('records the cost of computing the status of a position', async () => {
  const built = corpus();

  for (const id of POSITION_IDS) {
    const position = built.positions.find((candidate) => candidate.id === id);
    if (position === undefined) {
      throw new Error(`the corpus has no position "${id}"`);
    }

    let game = createGame(position.fen);

    const record = await measure({
      id: `rules.status.${id}`,
      title: `Compute the status of "${id}"`,
      category: 'rules.status',
      unit: 'ms',
      description:
        `Read the status of the "${id}" position with ` +
        '`computeStatus()` in `packages/chess-core/src/status.ts`, including ' +
        'the repetition count from the line\'s ledger.',
      runtime: 'node',
      warmup: 30,
      samples: 200,
      budgetMs: 30000,
      notes: [
        `The position offers ${position.legalMoveCount} legal move(s) and the ` +
          'status of the position is ' +
          `${game.status.over ? 'over' : 'in progress'}.`,
        'The position itself is built outside the timed region.',
      ],
      meta: {
        corpusPosition: id,
        fen: position.fen,
        legalMoveCount: position.legalMoveCount,
        statusOver: game.status.over,
      },
      prepare: () => {
        game = createGame(position.fen);
      },
      run: () => {
        sink = game.status;
      },
    });
    await publishRecord(record);
  }
});

it('records the cost of computing the status of a position with eight requests in flight', async () => {
  const built = corpus();
  const position = built.positions.find((candidate) => candidate.id === 'middlegame');
  if (position === undefined) {
    throw new Error('the corpus has no position "middlegame"');
  }
  const games = Array.from({ length: 8 }, () => createGame(position.fen));
  const ring = new WorkRing(games);

  const record = await measure({
    id: 'rules.status.middlegame.concurrency-8',
    title: 'Compute the status of "middlegame", eight in flight',
    category: 'rules.status',
    unit: 'ms',
    description:
      'Eight concurrent status computations on the middlegame position. The ' +
      'sample is the mean of the eight.',
    runtime: 'node',
    concurrency: 8,
    warmup: 20,
    samples: 120,
    budgetMs: 30000,
    meta: { corpusPosition: position.id },
    prepare: () => {
      for (let index = 0; index < games.length; index += 1) {
        games[index] = createGame(position.fen);
      }
      ring.reset();
    },
    run: () => {
      sink = ring.next().status;
    },
  });
  await publishRecord(record);
  if (sink === undefined) {
    throw new Error('the status sink was never written');
  }
});
