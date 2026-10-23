/**
 * Scenario: how long does it take to build the provider's input?
 *
 * Every turn hands the provider a *decision state*: the position rendered as
 * the contract asks for it — a FEN, the parsed fields, and the board rows.
 * The rules layer builds it from the FEN it has just rendered
 * (`decisionState()` in `packages/chess-core/src/game.ts`, which calls
 * `buildDecisionState()` in `packages/chess-core/src/decision.ts`).
 *
 * It is on the hot path of every turn, and it is paid *on top of* the replay
 * that has already rendered the same position.
 */

import { createGame } from '../../../../packages/chess-core/src/index.js';
import { it } from 'vitest';

import { corpus } from '../../lib/corpus.mts';
import { measure } from '../../lib/measure.mts';
import { publishRecord } from '../../lib/writers.mts';

const POSITION_IDS = ['middlegame', 'kiwipete', 'max-legal-moves'] as const;

/**
 * A sink for the measured value.
 *
 * `decisionState()` returns a fresh object, so the read has to be written as
 * a statement that uses the result; the sink keeps the call from being
 * optimised away.
 */
let sink: unknown;

it('records the cost of building the decision state', async () => {
  const built = corpus();

  for (const id of POSITION_IDS) {
    const position = built.positions.find((candidate) => candidate.id === id);
    if (position === undefined) {
      throw new Error(`the corpus has no position "${id}"`);
    }

    let game = createGame(position.fen);

    const record = await measure({
      id: `rules.decision-state.${id}`,
      title: `Build the decision state of "${id}"`,
      category: 'rules.decision-state',
      unit: 'ms',
      description:
        `Build the provider's input for the "${id}" position with ` +
        '`decisionState()` in `packages/chess-core/src/game.ts`: the FEN is ' +
        'rendered, parsed back into fields and turned into the board rows ' +
        'the contract asks for.',
      runtime: 'node',
      warmup: 100,
      samples: 400,
      budgetMs: 30000,
      notes: [
        `The position offers ${position.legalMoveCount} legal move(s).`,
        'The position itself is built outside the timed region; only the ' +
          'decision state is measured.',
      ],
      meta: { corpusPosition: id, fen: position.fen },
      prepare: () => {
        game = createGame(position.fen);
      },
      run: () => {
        sink = game.decisionState();
      },
    });
    await publishRecord(record);
  }

  if (sink === undefined) {
    throw new Error('the decision-state sink was never written');
  }
});
