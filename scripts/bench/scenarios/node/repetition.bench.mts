/**
 * Scenario: how long does repetition detection take?
 *
 * Two very different mechanisms live behind the same question, and the
 * server uses both:
 *
 *  - the **ledger** (`RepetitionLedger` in
 *    `packages/chess-core/src/repetition.ts`), which the game maintains as
 *    moves are played: one map insertion per move, and a map lookup per
 *    question. This is what `computeStatus` uses;
 *  - the **full scan** (`occurrenceCount()` in the same module), which walks
 *    the engine's whole verbose history and compares every position's
 *    identity with the current one. It is O(line length) and it allocates a
 *    verbose move object per ply.
 *
 * The full scan is what a caller gets when it asks the *engine* rather than
 * the game, and it is the mechanism the corpus builder uses to police
 * repetition. It is the more expensive of the two by a wide margin on a long
 * line, and it is measured here on the corpus's long lines.
 */

import { occurrenceCount, type ReplayMove } from '../../../../packages/chess-core/src/index.js';
import { RepetitionLedger } from '../../../../packages/chess-core/src/repetition.js';
import { it } from 'vitest';

import { corpus } from '../../lib/corpus.mts';
import { Chess } from '../../lib/engine.mts';
import { measure } from '../../lib/measure.mts';
import { publishRecord } from '../../lib/writers.mts';

/** Builds an engine instance that has played the given line. */
function engineWithLine(
  startFen: string,
  moves: readonly ReplayMove[],
): InstanceType<typeof Chess> {
  const engine = new Chess(startFen);
  for (const move of moves) {
    engine.move({
      from: move.from,
      to: move.to,
      ...(move.promotion === undefined ? {} : { promotion: move.promotion }),
    });
  }
  return engine;
}

/** Builds a ledger that has counted the given line. */
function ledgerWithLine(startFen: string, moves: readonly ReplayMove[]): RepetitionLedger {
  const ledger = new RepetitionLedger();
  const engine = new Chess(startFen);
  ledger.add(engine.fen());
  for (const move of moves) {
    engine.move({
      from: move.from,
      to: move.to,
      ...(move.promotion === undefined ? {} : { promotion: move.promotion }),
    });
    ledger.add(engine.fen());
  }
  return ledger;
}

it('records the cost of the repetition ledger lookup', async () => {
  const built = corpus();

  for (const id of ['history-100', 'history-250', 'history-398']) {
    const line = built.lines.find((candidate) => candidate.id === id);
    if (line === undefined) {
      throw new Error(`the corpus has no line "${id}"`);
    }
    const ledger = ledgerWithLine(line.startFen, line.moves);
    const fen = line.finalFen;

    const record = await measure({
      id: `rules.repetition.ledger-lookup.${id}`,
      title: `Repetition lookup in the ledger (${id})`,
      category: 'rules.repetition',
      unit: 'ms',
      description:
        `Ask the repetition ledger how often the current position occurred in a ` +
        `${line.moves.length}-ply line. This is the lookup ` +
        '`computeStatus()` performs on every status computation.',
      runtime: 'node',
      warmup: 100,
      samples: 400,
      budgetMs: 30000,
      notes: [
        'The ledger is a map keyed by the position identity, so the lookup ' +
          'does not grow with the length of the line.',
      ],
      meta: { corpusLine: line.id, plies: line.moves.length },
      run: () => {
        ledger.occurrencesOf(fen);
      },
    });
    await publishRecord(record);
  }
});

it('records the cost of the full repetition scan over a long history', async () => {
  const built = corpus();

  for (const id of ['history-100', 'history-250', 'history-398']) {
    const line = built.lines.find((candidate) => candidate.id === id);
    if (line === undefined) {
      throw new Error(`the corpus has no line "${id}"`);
    }
    const engine = engineWithLine(line.startFen, line.moves);

    const record = await measure({
      id: `rules.repetition.full-scan.${id}`,
      title: `Full repetition scan over a ${line.moves.length}-ply history`,
      category: 'rules.repetition',
      unit: 'ms',
      description:
        `Count the occurrences of the current position by walking the engine's ` +
        `whole verbose history of a ${line.moves.length}-ply line, with ` +
        '`occurrenceCount()` in `packages/chess-core/src/repetition.ts`.',
      runtime: 'node',
      warmup: 20,
      samples: 150,
      budgetMs: 30000,
      notes: [
        'This walk asks the engine for its verbose history, which allocates ' +
          'one move object per ply, and compares the identity of every ' +
          'position with the current one.',
      ],
      meta: { corpusLine: line.id, plies: line.moves.length },
      run: () => {
        occurrenceCount(engine);
      },
    });
    await publishRecord(record);
  }
});
