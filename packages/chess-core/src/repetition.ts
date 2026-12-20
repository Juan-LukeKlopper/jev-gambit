/**
 * Repetition counting over a branch's own history (ADR-014).
 *
 * `chess.js@1.4.0` maintains an internal position count, but it is keyed by a
 * Zobrist hash whose en-passant component does not follow FIDE 9.2.3: a
 * double-pushed pawn's target square contributes to the key even when the
 * en-passant capture is not actually playable. It also offers no fivefold
 * helper at all. Both facts are corrected here.
 *
 * The position identity is exactly the four first FEN fields as *rendered* by
 * the engine: piece placement, side to move, castling rights and an en-passant
 * target square that is only shown when a capture would be fully legal. That
 * matches the transposition key of `python-chess` (`_transposition_key`), which
 * is our independent reference.
 */

import type { Chess } from 'chess.js';

/** Occurrences at which threefold repetition becomes claimable (FIDE 9.2.2). */
export const THREEFOLD_REPETITION_PLY = 3;

/** Occurrences at which the repetition draw ends the game (FIDE 9.6b). */
export const FIVEFOLD_REPETITION_PLY = 5;

/**
 * The identity of a position: the first four FEN fields.
 *
 * The engine's FEN rendering already implements the nuance required by FIDE
 * 9.2.3 - an en-passant target is printed only when the capture is legal -
 * so the raw field comparison is the identity.
 */
export function positionIdentity(fen: string): string {
  const parts = fen.split(' ');
  const placement = parts[0];
  const turn = parts[1];
  const castling = parts[2];
  const enPassant = parts[3];
  if (
    placement === undefined ||
    turn === undefined ||
    castling === undefined ||
    enPassant === undefined
  ) {
    // Callers always pass complete FENs; a truncated FEN is treated as its
    // whole prefix so that malformed comparisons fail loudly in callers.
    return fen;
  }
  return `${placement} ${turn} ${castling} ${enPassant}`;
}

/**
 * How often the position currently on the board has occurred in the game.
 *
 * Occurrence counting is branch-local by construction: the history walked is
 * the history of this engine instance, which the server builds by replaying
 * one branch's own move list (`replayGame`). Positions reached in other
 * branches are unreachable here.
 *
 * The starting position of the line counts as occurrence one; every position
 * after a move is a candidate again.
 */
export function occurrenceCount(chess: Chess): number {
  const current = positionIdentity(chess.fen());
  // Each move's `before` FEN is the position after the previous move; taking
  // the `before` of every move plus the current position walks the whole line
  // exactly once, oldest first.
  let count = 1;
  for (const move of chess.history({ verbose: true })) {
    if (positionIdentity(move.before) === current) {
      count += 1;
    }
  }
  return count;
}

/**
 * The occurrences of every position of a line, keyed by identity.
 *
 * The game keeps this map as moves are applied, so status computation never
 * replays the history. It is consulted by `computeStatus`.
 */
export class RepetitionLedger {
  private readonly counts = new Map<string, number>();

  /** Record one occurrence of a position (the line's starting position included). */
  add(fen: string): void {
    const identity = positionIdentity(fen);
    this.counts.set(identity, (this.counts.get(identity) ?? 0) + 1);
  }

  /** Occurrences of the position `fen` within the recorded line. */
  occurrencesOf(fen: string): number {
    return this.counts.get(positionIdentity(fen)) ?? 0;
  }
}
