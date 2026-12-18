/**
 * What a move does to the board.
 *
 * The rules engine says what happened; this module says what the player
 * should see happen. A move is broken into the steps it is made of — a
 * capture, a slide, a promotion — so that the board can show each of them
 * in turn, and so that each of them can be checked on its own.
 *
 * Nothing here knows about the renderer. The board implements the
 * {@link AnimationBoard} interface, and the tests implement it over a plain
 * map. That is what makes it possible to check that a castling move moves
 * two pieces, or that an en passant capture removes the captured pawn from
 * the square it was actually standing on rather than from the square the
 * capturing pawn lands on.
 */

import type { Color, Piece, PromotionPiece, Square } from '@jevs-gambit/contracts';

import { fileOf, rankOf, squareAt } from './coordinates.js';

/** A piece, as the animator sees it. */
export interface AnimationPiece {
  readonly color: Color;
  readonly type: Piece;
}

/**
 * The board an animation is played on.
 *
 * The board owns the pieces; the animator only says what should happen to
 * them. Every method may be asynchronous, so the board can wait for a
 * movement to finish before the next step begins.
 */
export interface AnimationBoard {
  /** The piece standing on a square, if any. */
  pieceAt(square: Square): AnimationPiece | undefined;
  /** Take the piece off a square. */
  removeAt(square: Square): Promise<void>;
  /** Move the piece standing on `from` onto `to`. */
  movePiece(from: Square, to: Square): Promise<void>;
  /** Replace the piece on a square with one of another type. */
  changePiece(square: Square, type: Piece): Promise<void>;
}

/** A move, described well enough to animate it. */
export interface MoveHint {
  readonly from: Square;
  readonly to: Square;
  readonly promotion?: PromotionPiece;
  /** The contract's flag vocabulary: `K`, `Q`, `e`, `p`. */
  readonly flags: readonly string[];
}

/** The flag for a kingside castle. */
export const CASTLE_KINGSIDE = 'K';
/** The flag for a queenside castle. */
export const CASTLE_QUEENSIDE = 'Q';
/** The flag for an en passant capture. */
export const EN_PASSANT = 'e';
/** The flag for a promotion. */
export const PROMOTION = 'p';

/** The two squares a piece travels between. */
export interface Slide {
  readonly from: Square;
  readonly to: Square;
}

/** One step of a move. */
export type AnimationStep =
  | { readonly kind: 'capture'; readonly square: Square }
  | { readonly kind: 'slide'; readonly from: Square; readonly to: Square }
  | { readonly kind: 'castle'; readonly king: Slide; readonly rook: Slide }
  | { readonly kind: 'promote'; readonly square: Square; readonly piece: PromotionPiece };

/**
 * The steps that make up a move.
 *
 * The flags come from the rules engine. `K` and `Q` say that the rook
 * travels with the king, `e` says that the captured pawn is not on the
 * square the capturing pawn lands on, and `p` says that the pawn becomes
 * something else on the last rank. A capture is not flagged: the contract
 * has no flag for it, so the board is asked what is standing on the
 * destination square instead.
 */
export function planMove(hint: MoveHint, board: AnimationBoard): readonly AnimationStep[] {
  const steps: AnimationStep[] = [];
  const flags = new Set(hint.flags);
  const rank = rankOf(hint.from);

  const captured = captureSquare(hint, board, flags);
  if (captured !== null) {
    steps.push({ kind: 'capture', square: captured });
  }

  if (flags.has(CASTLE_KINGSIDE)) {
    // The rook travels with the king, so the two of them move together.
    steps.push({
      kind: 'castle',
      king: { from: hint.from, to: hint.to },
      rook: { from: squareAt(7, rank), to: squareAt(5, rank) },
    });
  } else if (flags.has(CASTLE_QUEENSIDE)) {
    steps.push({
      kind: 'castle',
      king: { from: hint.from, to: hint.to },
      rook: { from: squareAt(0, rank), to: squareAt(3, rank) },
    });
  } else {
    steps.push({ kind: 'slide', from: hint.from, to: hint.to });
  }

  if (hint.promotion !== undefined || flags.has(PROMOTION)) {
    steps.push({ kind: 'promote', square: hint.to, piece: hint.promotion ?? 'q' });
  }

  return steps;
}

/**
 * The square the captured piece is standing on, if the move captures one.
 *
 * An en passant capture is the awkward case: the pawn that is taken is on
 * a different square from the one the capturing pawn lands on. The flag
 * says so, and the board is asked as well, because a pawn that moves
 * diagonally onto an empty square can only be taking a pawn en passant.
 */
function captureSquare(
  hint: MoveHint,
  board: AnimationBoard,
  flags: ReadonlySet<string>,
): Square | null {
  // A pawn that moves diagonally may be taking a pawn en passant, in which
  // case the pawn it takes is on the square beside it rather than on the
  // square it lands on.
  const diagonal = fileOf(hint.from) !== fileOf(hint.to);
  const beside = squareAt(fileOf(hint.to), rankOf(hint.from));

  if (flags.has(EN_PASSANT) && diagonal) {
    return beside;
  }
  if (board.pieceAt(hint.to) !== undefined) {
    return hint.to;
  }
  if (diagonal && board.pieceAt(hint.from)?.type === 'p' && board.pieceAt(beside) !== undefined) {
    return beside;
  }
  return null;
}

/** Carry out one step of a move. */
export async function applyStep(board: AnimationBoard, step: AnimationStep): Promise<void> {
  switch (step.kind) {
    case 'capture':
      await board.removeAt(step.square);
      return;
    case 'slide':
      await board.movePiece(step.from, step.to);
      return;
    case 'castle':
      // The king and the rook travel together.
      await Promise.all([
        board.movePiece(step.king.from, step.king.to),
        board.movePiece(step.rook.from, step.rook.to),
      ]);
      return;
    case 'promote': {
      const piece = board.pieceAt(step.square);
      if (piece === undefined) {
        return;
      }
      await board.changePiece(step.square, step.piece);
      return;
    }
  }
}

/**
 * Play a move on a board.
 *
 * The captured piece starts toppling at the same time as the capturing
 * piece slides toward its square, so a capture reads as one gesture rather
 * than a pause followed by a slide. The capture is still removed from the
 * board first: the slide always sees the captured square as empty. Every
 * other step (castling, promotion) waits in order.
 */
export async function performMove(board: AnimationBoard, hint: MoveHint): Promise<void> {
  const steps = planMove(hint, board);
  let index = 0;
  while (index < steps.length) {
    const step = steps[index];
    if (step === undefined) {
      break;
    }
    const next = steps[index + 1];
    if (step.kind === 'capture' && next?.kind === 'slide') {
      await Promise.all([applyStep(board, step), applyStep(board, next)]);
      index += 2;
      continue;
    }
    await applyStep(board, step);
    index += 1;
  }
}
