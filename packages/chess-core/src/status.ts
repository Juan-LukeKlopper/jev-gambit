/**
 * Terminal state and claimable draw detection.
 *
 * The rules layer distinguishes two kinds of end:
 *
 *  - **Automatic** terminations. The game ends by itself: checkmate,
 *    stalemate, insufficient material and the seventy-five move rule. These
 *    set `over: true` and carry a result.
 *  - **Claimable** draws. Threefold repetition and the fifty move rule can be
 *    claimed by a player, so they are reported but never end the game on
 *    their own. `over` stays `false`.
 *
 * Resignation, timeout and the other application-level endings are not
 * decided here: the caller sets them.
 */

import type { Color, GameStatus } from '@jevs-gambit/contracts';
import type { Chess } from 'chess.js';

import { halfmoveClock } from './fen.js';

/** Half-moves without a capture or a pawn move at which the fifty move rule can be claimed. */
export const FIFTY_MOVE_CLAIM_PLY = 100;

/** Half-moves without a capture or a pawn move at which the seventy-five move rule ends the game. */
export const SEVENTY_FIVE_MOVE_PLY = 150;

/**
 * The status of a position.
 *
 * `result` is present only when the game is over. `claimable` is always
 * present; when the game is over there is nothing left to claim.
 */
export function computeStatus(chess: Chess): GameStatus {
  const halfmove = halfmoveClock(chess.fen());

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
    return {
      over: true,
      result: 'draw',
      termination: { kind: 'seventy-five-move-rule', automatic: true },
      claimable: { threefoldRepetition: false, fiftyMoveRule: false },
    };
  }

  return {
    over: false,
    claimable: {
      threefoldRepetition: chess.isThreefoldRepetition(),
      fiftyMoveRule: halfmove >= FIFTY_MOVE_CLAIM_PLY,
    },
  };
}
