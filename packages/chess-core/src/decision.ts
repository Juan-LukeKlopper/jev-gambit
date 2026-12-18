/**
 * The position as presented to a decision model.
 *
 * The result conforms to `decisionStateSchema` in `@jevs-gambit/contracts`:
 * the server sends it straight to a provider, so it is validated in the
 * package's own tests.
 */

import type { DecisionState } from '@jevs-gambit/contracts';
import type { Chess } from 'chess.js';

import { boardRows, parseFen } from './fen.js';

/** The largest number of recent moves the contract allows. */
export const MAX_RECENT_SAN = 16;

/** The default number of recent moves included in a decision state. */
export const DEFAULT_RECENT_LIMIT = 8;

/**
 * Build the decision state for a position.
 *
 * `sanHistory` is the SAN of every move played so far, oldest first; the
 * tail of that list gives the model a little context.
 */
export function buildDecisionState(
  chess: Chess,
  sanHistory: readonly string[],
  recentLimit: number = DEFAULT_RECENT_LIMIT,
): DecisionState {
  const fen = chess.fen();
  const parsed = parseFen(fen);
  const limit = Number.isFinite(recentLimit)
    ? Math.min(Math.max(Math.trunc(recentLimit), 0), MAX_RECENT_SAN)
    : DEFAULT_RECENT_LIMIT;

  return {
    fen,
    turn: parsed.turn,
    board: boardRows(parsed.placement),
    // The contract's castling field is `KQkq` with no placeholder, so a
    // position without castling rights reports an empty string.
    castling: parsed.castling,
    enPassant: parsed.enPassant,
    halfmoveClock: parsed.halfmove,
    fullmoveNumber: parsed.fullmove,
    recentSan: sanHistory.slice(Math.max(sanHistory.length - limit, 0)),
    inCheck: chess.isCheck(),
  };
}
