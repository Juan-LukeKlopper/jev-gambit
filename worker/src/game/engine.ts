/**
 * The rules layer, as the game service uses it.
 *
 * Two things happen here and nowhere else:
 *
 *  - a line of moves is turned back into a live position, so that
 *    repetition-sensitive state is always recomputed for the line it belongs
 *    to. A branch is a different line, so its threefold count is its own;
 *  - a played move is turned back into the compact form the store keeps.
 */

import {
  replayGame,
  type ChessGame,
  type PlayedMove,
  type ReplayMove,
} from '@jevs-gambit/chess-core';

import { GameError } from './errors.js';

/**
 * Rebuilds the position of a line.
 *
 * @throws GameError `internal-error` when the stored line cannot be replayed,
 * which means the stored state is corrupt rather than the request being
 * wrong.
 */
export function buildGame(startFen: string, moves: readonly ReplayMove[]): ChessGame {
  try {
    return replayGame(startFen, moves);
  } catch (error: unknown) {
    throw new GameError(
      'internal-error',
      'The stored game line could not be replayed.',
      error instanceof Error ? error.name : 'unknown',
    );
  }
}

/** Converts a played move into the compact form the store keeps. */
export function toReplayMove(move: PlayedMove): ReplayMove {
  return move.promotion === undefined
    ? { from: move.from, to: move.to }
    : { from: move.from, to: move.to, promotion: move.promotion };
}
