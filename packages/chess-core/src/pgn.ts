/**
 * Portable Game Notation export.
 *
 * `chess.js` produces the movetext and the `SetUp`/`FEN` headers for games
 * that do not start from the standard position; this module adds the result
 * of the game, which the engine does not know about.
 */

import type { GameResult } from '@jevs-gambit/contracts';
import type { Chess } from 'chess.js';

/** The PGN result token for a game result. */
export function pgnResult(result: GameResult | undefined): string {
  switch (result) {
    case 'white':
      return '1-0';
    case 'black':
      return '0-1';
    case 'draw':
      return '1/2-1/2';
    default:
      return '*';
  }
}

/**
 * The line as PGN.
 *
 * The result header and the movetext terminator always agree, as required by
 * section 8.2.6 of the PGN specification.
 */
export function buildPgn(chess: Chess, result: GameResult | undefined): string {
  chess.setHeader('Result', pgnResult(result));
  return chess.pgn();
}
