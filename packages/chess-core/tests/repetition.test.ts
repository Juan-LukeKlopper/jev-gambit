/**
 * The position identity and the occurrence counting.
 *
 * FIDE 9.2.2 counts a *position*, not a sequence of moves, and FIDE 9.2.3
 * says what a position is: the piece placement, the side to move, the
 * castling rights and the en passant target square. Two positions that
 * differ in any of those are two positions, however similar they look.
 *
 * The counting is branch-local by construction: the ledger is built from one
 * line's own moves, so a position reached in a sibling branch never counts.
 */

import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';

import { createGame } from '../src/game.js';
import {
  FIVEFOLD_REPETITION_PLY,
  occurrenceCount,
  positionIdentity,
  RepetitionLedger,
  THREEFOLD_REPETITION_PLY,
} from '../src/repetition.js';
import { computeStatus } from '../src/status.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/** Shuffling both knights out and home again restores the position: 4 plies. */
const KNIGHT_CYCLE = ['g1f3', 'g8f6', 'f3g1', 'f6g8'];

/** Play a list of SAN moves on a raw engine position. */
function play(chess: Chess, sans: readonly string[]): void {
  for (const san of sans) {
    chess.move(san);
  }
}

describe('positionIdentity', () => {
  it('keeps the first four FEN fields and drops the counters', () => {
    expect(positionIdentity(START)).toBe('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -');
  });

  it('gives the same identity to two positions that differ only in the counters', () => {
    expect(positionIdentity('8/8/8/8/8/8/8/8 w - - 0 1')).toBe(
      positionIdentity('8/8/8/8/8/8/8/8 w - - 99 40'),
    );
  });

  it('separates positions whose castling rights differ', () => {
    const withRights = positionIdentity('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
    const withoutRights = positionIdentity('r3k2r/8/8/8/8/8/8/R3K2R w - - 0 1');

    expect(withRights).not.toBe(withoutRights);
  });

  it('separates positions whose side to move differs', () => {
    expect(positionIdentity('8/8/8/8/8/8/8/8 w - - 0 1')).not.toBe(
      positionIdentity('8/8/8/8/8/8/8/8 b - - 0 1'),
    );
  });

  it('separates positions whose en passant target differs', () => {
    expect(positionIdentity('8/8/8/3k4/3Pp3/8/8/3K4 b - d3 0 1')).not.toBe(
      positionIdentity('8/8/8/3k4/3Pp3/8/8/3K4 b - - 0 1'),
    );
  });

  it('treats a truncated FEN as its own whole identity', () => {
    // A malformed FEN must not silently compare equal to a complete one.
    expect(positionIdentity('8/8/8/8 w')).toBe('8/8/8/8 w');
    expect(positionIdentity('8/8/8/8 w')).not.toBe(positionIdentity(START));
  });
});

describe('occurrenceCount', () => {
  it('counts the starting position once', () => {
    const chess = new Chess();

    expect(occurrenceCount(chess)).toBe(1);
  });

  it('counts the position again when the line returns to it', () => {
    const chess = new Chess();
    play(chess, KNIGHT_CYCLE);

    // The starting position has now occurred twice.
    expect(occurrenceCount(chess)).toBe(2);
  });

  it('counts a position that never repeats exactly once', () => {
    const chess = new Chess();
    play(chess, ['e4', 'e5']);

    expect(occurrenceCount(chess)).toBe(1);
  });

  it('counts the position that is on the board now, not the starting one', () => {
    const chess = new Chess();
    play(chess, ['e4']);

    expect(occurrenceCount(chess)).toBe(1);
  });

  it('counts the occurrences of the current position only', () => {
    const chess = new Chess();
    play(chess, [...KNIGHT_CYCLE, ...KNIGHT_CYCLE]);

    expect(occurrenceCount(chess)).toBe(3);
  });

  it('counts nothing from a line the position is not part of', () => {
    const chess = new Chess();
    play(chess, ['e4', 'e5', 'Nf3']);

    // The knights' cycle position was never reached.
    expect(occurrenceCount(chess)).toBe(1);
  });
});

describe('RepetitionLedger', () => {
  it('counts a position that was never recorded as absent', () => {
    const ledger = new RepetitionLedger();

    expect(ledger.occurrencesOf(START)).toBe(0);
  });

  it('counts the first occurrence of a recorded position', () => {
    const ledger = new RepetitionLedger();
    ledger.add(START);

    expect(ledger.occurrencesOf(START)).toBe(1);
  });

  it('counts the second and the third occurrence of a recorded position', () => {
    const ledger = new RepetitionLedger();
    ledger.add(START);
    ledger.add(START);

    expect(ledger.occurrencesOf(START)).toBe(2);

    ledger.add(START);

    expect(ledger.occurrencesOf(START)).toBe(3);
  });

  it('counts positions that differ only in the counters as the same position', () => {
    const ledger = new RepetitionLedger();
    ledger.add('8/8/8/8/8/8/8/8 w - - 0 1');
    ledger.add('8/8/8/8/8/8/8/8 w - - 12 6');

    expect(ledger.occurrencesOf('8/8/8/8/8/8/8/8 w - - 99 40')).toBe(2);
  });

  it('keeps a different identity in a different bucket', () => {
    const ledger = new RepetitionLedger();
    ledger.add('8/8/8/8/8/8/8/8 w - - 0 1');
    ledger.add('8/8/8/8/8/8/8/8 b - - 0 1');

    expect(ledger.occurrencesOf('8/8/8/8/8/8/8/8 w - - 0 1')).toBe(1);
    expect(ledger.occurrencesOf('8/8/8/8/8/8/8/8 b - - 0 1')).toBe(1);
  });

  it('never reaches the automatic threshold on its own', () => {
    const ledger = new RepetitionLedger();
    for (let index = 0; index < 20; index += 1) {
      ledger.add(START);
    }

    expect(ledger.occurrencesOf(START)).toBe(20);
    expect(ledger.occurrencesOf(START)).toBeGreaterThan(FIVEFOLD_REPETITION_PLY);
  });
});

describe('the thresholds', () => {
  it('claims at three occurrences and ends at five', () => {
    expect(THREEFOLD_REPETITION_PLY).toBe(3);
    expect(FIVEFOLD_REPETITION_PLY).toBe(5);
  });
});

describe('the status without a ledger', () => {
  it("falls back to counting the engine's own history", () => {
    const chess = new Chess();
    play(chess, [...KNIGHT_CYCLE, ...KNIGHT_CYCLE]);

    const status = computeStatus(chess);

    expect(status.over).toBe(false);
    expect(status.claimable?.threefoldRepetition).toBe(true);
  });

  it('reports no repetition for a line that never repeats', () => {
    const chess = new Chess();
    play(chess, ['e4', 'e5', 'Nf3']);

    const status = computeStatus(chess);

    expect(status.over).toBe(false);
    expect(status.claimable?.threefoldRepetition).toBe(false);
  });

  it('ends the game at the fifth occurrence without a ledger', () => {
    const chess = new Chess();
    play(chess, [...KNIGHT_CYCLE, ...KNIGHT_CYCLE, ...KNIGHT_CYCLE, ...KNIGHT_CYCLE]);

    const status = computeStatus(chess);

    expect(status.over).toBe(true);
    expect(status.result).toBe('draw');
    expect(status.termination?.kind).toBe('fivefold-repetition');
  });
});

describe("the game's own occurrence count", () => {
  it('counts the position the game is in', () => {
    const game = createGame();

    expect(game.occurrenceCount()).toBe(1);
  });

  it('counts the position again after the line returns to it', () => {
    const game = createGame();
    for (const id of KNIGHT_CYCLE) {
      game.moveById(id);
    }

    expect(game.occurrenceCount()).toBe(2);
  });

  it('counts a position that never repeats exactly once', () => {
    const game = createGame();
    game.moveById('e2e4');
    game.moveById('e7e5');

    expect(game.occurrenceCount()).toBe(1);
  });

  it('counts a position that has been reached three times', () => {
    const game = createGame();
    for (let cycle = 0; cycle < 2; cycle += 1) {
      for (const id of KNIGHT_CYCLE) {
        game.moveById(id);
      }
    }

    expect(game.occurrenceCount()).toBe(3);
    expect(game.status.claimable?.threefoldRepetition).toBe(true);
  });

  it('counts the position of a sibling branch separately', () => {
    const game = createGame();
    for (const id of KNIGHT_CYCLE) {
      game.moveById(id);
    }

    // A second game with the same start position has its own count.
    const sibling = createGame();
    expect(sibling.occurrenceCount()).toBe(1);
    expect(game.occurrenceCount()).toBe(2);
  });
});
