/**
 * The public vocabulary of the rules layer.
 *
 * These types are deliberately narrow: everything that crosses a trust
 * boundary is validated by `@jevs-gambit/contracts`, and this package only
 * ever produces values that satisfy those schemas.
 */

import type {
  Color,
  DecisionState,
  GameStatus,
  LegalMove,
  PlayedMove,
  PromotionPiece,
  Square,
} from '@jevs-gambit/contracts';

export type { Color, DecisionState, GameStatus, LegalMove, PlayedMove, PromotionPiece, Square };

/** Why a move was refused. */
export type MoveFailureReason =
  /** The move is not legal in this position. */
  | 'illegal-move'
  /** The supplied id does not match any legal move. */
  | 'unknown-move'
  /** A pawn reached the last rank and no promotion piece was given. */
  | 'promotion-required'
  /** The promotion piece is not one of `q`, `r`, `b`, `n`. */
  | 'promotion-invalid';

/** The result of a move attempt: either the move that was played, or why it was refused. */
export type MoveOutcome =
  | { readonly ok: true; readonly move: PlayedMove }
  | { readonly ok: false; readonly reason: MoveFailureReason };

/** A move as supplied by a client, in coordinates rather than identifiers. */
export interface MoveInput {
  readonly from: Square;
  readonly to: Square;
  readonly promotion?: PromotionPiece;
}

/** A move as stored in a game's history, used to rebuild a line. */
export interface ReplayMove {
  readonly from: Square;
  readonly to: Square;
  readonly promotion?: PromotionPiece;
}

/**
 * The shape of a verbose move description.
 *
 * This mirrors `chess.js`'s verbose move object. `flags` accepts either the
 * string form used by `chess.js@1` (`'k'`, `'e'`, `'p'`, ...) or an array of
 * the same single-character flags; both are normalised to the flag vocabulary
 * used by `@jevs-gambit/contracts` (`K`, `Q`, `e`, `p`).
 */
export interface VerboseMoveLike {
  from: string;
  to: string;
  san: string;
  piece: string;
  promotion?: string;
  captured?: string;
  flags?: string[] | string;
}

/**
 * A single chess game.
 *
 * The interface is intentionally free of engine concepts: callers ask for
 * legal moves, play a move, and read the resulting state. Nothing here
 * exposes the underlying engine, so the implementation can change without
 * touching callers.
 */
export interface ChessGame {
  /** The current position in FEN. */
  readonly fen: string;
  /** The side to move. */
  readonly turn: Color;
  /** Whether the side to move is in check. */
  readonly isCheck: boolean;
  /** Terminal state, automatic terminations and claimable draws. */
  readonly status: GameStatus;

  /** Occurrences of the current position in this line's history (branch-local). */
  occurrenceCount(): number;

  /** Every legal move in the current position. */
  legalMoves(): LegalMove[];
  /** The identifiers of every legal move in the current position. */
  legalMoveIds(): string[];
  /** Whether `id` identifies a legal move in the current position. */
  hasLegalMoveId(id: string): boolean;

  /** Play a move given in coordinates. */
  move(input: MoveInput): MoveOutcome;
  /** Play a move given its identifier. */
  moveById(id: string): MoveOutcome;

  /** Every move played on this line, oldest first. */
  history(): readonly PlayedMove[];
  /** The SAN of every move played on this line, oldest first. */
  sanHistory(): readonly string[];
  /** The line as Portable Game Notation. */
  pgn(): string;

  /** The position as presented to a decision model. */
  decisionState(recentLimit?: number): DecisionState;

  /** An independent copy of this game, including its full history. */
  clone(): ChessGame;
}
