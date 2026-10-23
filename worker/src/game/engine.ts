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
import type { GameStatus } from '@jevs-gambit/contracts';

import { GameError } from './errors.js';
import type { BranchState, GameState } from './state.js';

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

/**
 * The status of a branch, with a recorded resignation applied.
 *
 * The rules engine knows about checkmate, stalemate and the automatic draws.
 * It does not know that a player resigned, because that is not a rule of
 * chess: it is a fact about the game, and the authoritative state records it.
 * This function is where the two are combined into the single status a client
 * reads.
 *
 * A resignation is **not** automatic — a player has to agree to it — so the
 * termination it produces says so.
 */
export function branchStatus(state: GameState, branch: BranchState): GameStatus {
  const base = buildGame(state.startFen, branch.moves).status;
  const resignation = branch.resignation;
  if (resignation === null || base.over) {
    // Either nothing was recorded, or the rules ended the game by
    // themselves — and a rule that ends the game is the stronger statement.
    return base;
  }
  return {
    over: true,
    result: resignation.winner,
    termination: { kind: 'resignation', automatic: false, winner: resignation.winner },
    claimable: { threefoldRepetition: false, fiftyMoveRule: false },
  };
}

/** The other colour. */
export function oppositeColor(color: 'white' | 'black'): 'white' | 'black' {
  return color === 'white' ? 'black' : 'white';
}
