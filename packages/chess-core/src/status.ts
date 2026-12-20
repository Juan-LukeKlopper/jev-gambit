/**
 * Terminal state and claimable draw detection.
 *
 * The rules layer distinguishes two kinds of end:
 *
 *  - **Automatic** terminations. The game ends by itself: checkmate,
 *    stalemate, insufficient material, the seventy-five move rule and
 *    fivefold repetition. These set `over: true` and carry a result.
 *  - **Claimable** draws. Threefold repetition and the fifty move rule can be
 *    claimed by a player, so they are reported but never end the game on
 *    their own (ADR-014: claiming is not implemented in this phase; the flags
 *    are advisory). `over` stays `false`.
 *
 * Resignation, timeout and the other application-level endings are not
 * decided here: the caller sets them.
 */

import type { Color, GameStatus } from '@jevs-gambit/contracts';
import type { Chess } from 'chess.js';

import { halfmoveClock } from './fen.js';
import {
  FIVEFOLD_REPETITION_PLY,
  occurrenceCount,
  THREEFOLD_REPETITION_PLY,
  type RepetitionLedger,
} from './repetition.js';

/** Half-moves without a capture or a pawn move at which the fifty move rule can be claimed. */
export const FIFTY_MOVE_CLAIM_PLY = 100;

/** Half-moves without a capture or a pawn move at which the seventy-five move rule ends the game. */
export const SEVENTY_FIVE_MOVE_PLY = 150;

/**
 * The status of a position.
 *
 * `result` is present only when the game is over. `claimable` is always
 * present; when the game is over there is nothing left to claim.
 *
 * Repetition counting prefers a `RepetitionLedger` the game has maintained
 * while moves were played; without one, it replays the engine's own history -
 * which is the branch-local line and nothing else.
 */
export function computeStatus(chess: Chess, ledger?: RepetitionLedger): GameStatus {
  const halfmove = halfmoveClock(chess.fen());
  const occurrences =
    ledger === undefined ? occurrenceCount(chess) : ledger.occurrencesOf(chess.fen());

  if (chess.isCheckmate()) {
    const winner: Color = chess.turn() === 'w' ? 'black' : 'white';
    return {
      over: true,
      result: winner,
      termination: { kind: 'checkmate', automatic: true, winner },
      claimable: { threefoldRepetition: false, fiftyMoveRule: false },
    };
  }

  if (chess.isStalemate()) {
    return {
      over: true,
      result: 'draw',
      termination: { kind: 'stalemate', automatic: true },
      claimable: { threefoldRepetition: false, fiftyMoveRule: false },
    };
  }

  if (chess.isInsufficientMaterial()) {
    return {
      over: true,
      result: 'draw',
      termination: { kind: 'insufficient-material', automatic: true },
      claimable: { threefoldRepetition: false, fiftyMoveRule: false },
    };
  }

  if (halfmove >= SEVENTY_FIVE_MOVE_PLY) {
    // FIDE 9.6a takes precedence over the repetition draw of 9.6b.
    return {
      over: true,
      result: 'draw',
      termination: { kind: 'seventy-five-move-rule', automatic: true },
      claimable: { threefoldRepetition: false, fiftyMoveRule: false },
    };
  }

  if (occurrences >= FIVEFOLD_REPETITION_PLY) {
    // FIDE 9.6b: the fifth occurrence ends the game without a claim.
    return {
      over: true,
      result: 'draw',
      termination: { kind: 'fivefold-repetition', automatic: true },
      claimable: { threefoldRepetition: false, fiftyMoveRule: false },
    };
  }

  return {
    over: false,
    claimable: {
      threefoldRepetition: occurrences >= THREEFOLD_REPETITION_PLY,
      fiftyMoveRule: halfmove >= FIFTY_MOVE_CLAIM_PLY,
    },
  };
}
