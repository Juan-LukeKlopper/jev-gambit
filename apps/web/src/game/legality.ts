/**
 * Legal-move bookkeeping.
 *
 * The browser keeps its own copy of the legal move set so that it can
 * highlight destinations instantly, without waiting for the server. The
 * server's copy is always the one that counts: if the two disagree the
 * client throws its own position away and rebuilds from the server's FEN.
 */

import type { LegalMove, Square } from '@jevs-gambit/contracts';

/** Destinations available from each origin square. */
export type HighlightMap = ReadonlyMap<Square, readonly LegalMove[]>;

/** Group legal moves by the square they start from. */
export function buildHighlightMap(moves: readonly LegalMove[]): Map<Square, LegalMove[]> {
  const map = new Map<Square, LegalMove[]>();
  for (const move of moves) {
    const existing = map.get(move.from);
    if (existing === undefined) {
      map.set(move.from, [move]);
    } else {
      existing.push(move);
    }
  }
  return map;
}

/** The legal moves that start on `square`. */
export function movesFromSquare(moves: readonly LegalMove[], square: Square): readonly LegalMove[] {
  return moves.filter((move) => move.from === square);
}

/** The legal moves that end on `square`, given a set of candidate origins. */
export function movesToSquare(moves: readonly LegalMove[], square: Square): readonly LegalMove[] {
  return moves.filter((move) => move.to === square);
}

/** The sorted identifiers of a legal move set, for comparing two sets. */
export function legalMoveIds(moves: readonly LegalMove[]): string[] {
  return moves.map((move) => move.id).sort();
}

/** The outcome of comparing the server's legal moves with the local ones. */
export interface ReconcileResult {
  /** The moves to use. Always the server's. */
  readonly moves: readonly LegalMove[];
  /** Whether the two sets disagreed. */
  readonly diverged: boolean;
}

/**
 * Compare the server's legal move set with the locally computed one.
 *
 * The server wins, always. A divergence means the client's position has
 * drifted from the server's, so the caller must rebuild its local game from
 * the server's FEN before continuing.
 */
export function reconcileLegalMoves(
  serverMoves: readonly LegalMove[],
  localMoves: readonly LegalMove[],
): ReconcileResult {
  const server = legalMoveIds(serverMoves);
  const local = legalMoveIds(localMoves);
  const diverged =
    server.length !== local.length || server.some((id, index) => id !== local[index]);
  return { moves: serverMoves, diverged };
}
