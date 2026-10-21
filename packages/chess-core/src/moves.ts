/**
 * Move identifiers and the conversion of engine moves into contract shapes.
 *
 * A move identifier is `from` + `to`, with the promotion piece appended when
 * the move promotes: `e2e4`, `e7e8q`. The identifier set is a subset of the
 * character class accepted by every supported provider's option-key grammar,
 * so an identifier can be used verbatim as a model option name, and it
 * matches `moveIdSchema` in `@jevs-gambit/contracts`.
 */

import type { LegalMove, Piece, PlayedMove, PromotionPiece, Square } from '@jevs-gambit/contracts';

import { InvalidMoveError } from './errors.js';
import type { VerboseMoveLike } from './types.js';

/** The flag vocabulary used by `legalMoveSchema` in the contracts. */
export type LegalFlag = 'K' | 'Q' | 'e' | 'p';

const SQUARE_PATTERN = /^[a-h][1-8]$/;
const MOVE_ID_PATTERN = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/;
const PIECES: readonly string[] = ['p', 'n', 'b', 'r', 'q', 'k'];
const PROMOTION_PIECES: readonly string[] = ['q', 'r', 'b', 'n'];

/**
 * Canonical flag order, so that two descriptions of the same move always
 * produce the same flag list regardless of how the engine ordered them.
 */
const FLAG_ORDER: readonly LegalFlag[] = ['K', 'Q', 'e', 'p'];

/**
 * Engine flag characters mapped onto the contract vocabulary.
 *
 * `chess.js@1` uses a single string of characters (`'k'` for a kingside
 * castle, `'q'` for a queenside castle, `'e'` for an en passant capture and
 * `'p'` for a promotion); the contract uses `K`, `Q`, `e` and `p`. Both
 * spellings are accepted on input.
 */
const FLAG_ALIASES: Readonly<Record<string, LegalFlag>> = {
  k: 'K',
  K: 'K',
  q: 'Q',
  Q: 'Q',
  e: 'e',
  p: 'p',
};

/** Whether `value` is an algebraic square such as `e4`. */
export function isSquare(value: string): value is Square {
  return SQUARE_PATTERN.test(value);
}

/** Whether `value` is a promotion piece (`q`, `r`, `b` or `n`). */
export function isPromotionPiece(value: string): value is PromotionPiece {
  return PROMOTION_PIECES.includes(value);
}

/** The stable identifier of a move. */
export function moveId(from: Square, to: Square, promotion?: PromotionPiece): string {
  return promotion === undefined ? `${from}${to}` : `${from}${to}${promotion}`;
}

/** A move identifier broken into its parts. */
export interface ParsedMoveId {
  readonly from: Square;
  readonly to: Square;
  readonly promotion?: PromotionPiece;
}

/**
 * Parse a move identifier.
 *
 * Returns `null` for anything that is not a well-formed identifier; the
 * caller decides whether that means "unknown move" or "illegal move".
 */
export function parseMoveId(id: string): ParsedMoveId | null {
  const match = MOVE_ID_PATTERN.exec(id);
  if (match === null) {
    return null;
  }
  const from = match[1];
  const to = match[2];
  const promotion = match[3];
  if (from === undefined || to === undefined) {
    return null;
  }
  if (promotion === undefined) {
    return { from, to };
  }
  return { from, to, promotion: promotion as PromotionPiece };
}

/**
 * Normalise engine flags into the contract vocabulary.
 *
 * Accepts the character string used by `chess.js@1` or an array of single
 * character flags. Flags the contract does not model (a capture, a double
 * pawn push) are dropped; the captured piece is reported separately.
 */
export function normaliseFlags(flags: string[] | string | undefined): LegalFlag[] {
  if (flags === undefined) {
    return [];
  }
  const characters = typeof flags === 'string' ? flags.split('') : flags;
  const found = new Set<LegalFlag>();
  for (const character of characters) {
    const flag = FLAG_ALIASES[character];
    if (flag !== undefined) {
      found.add(flag);
    }
  }
  return FLAG_ORDER.filter((flag) => found.has(flag));
}

/**
 * Convert a verbose move description into a contract `LegalMove`.
 *
 * @throws InvalidMoveError if the description cannot be represented.
 */
export function toLegalMove(verbose: VerboseMoveLike): LegalMove {
  const from = requireSquare(verbose.from, 'from');
  const to = requireSquare(verbose.to, 'to');
  const piece = requirePiece(verbose.piece, 'piece');
  const san = requireSan(verbose.san);
  const promotion =
    verbose.promotion === undefined ? undefined : requirePromotion(verbose.promotion, 'promotion');
  const flags = normaliseFlags(verbose.flags);

  const move: LegalMove = { id: moveId(from, to, promotion), san, from, to, piece };
  if (promotion !== undefined) {
    move.promotion = promotion;
  }
  if (verbose.captured !== undefined) {
    move.capture = requirePiece(verbose.captured, 'captured');
  }
  if (flags.length > 0) {
    move.flags = flags;
  }
  return move;
}

/**
 * Convert a verbose move description into a contract `PlayedMove`.
 *
 * @throws InvalidMoveError if the description cannot be represented.
 */
export function toPlayedMove(verbose: VerboseMoveLike): PlayedMove {
  const from = requireSquare(verbose.from, 'from');
  const to = requireSquare(verbose.to, 'to');
  const san = requireSan(verbose.san);
  const promotion =
    verbose.promotion === undefined ? undefined : requirePromotion(verbose.promotion, 'promotion');

  const played: PlayedMove = { id: moveId(from, to, promotion), san, from, to };
  if (promotion !== undefined) {
    played.promotion = promotion;
  }
  return played;
}

function requireSquare(value: string, field: string): Square {
  if (!isSquare(value)) {
    throw new InvalidMoveError(`invalid ${field} square: ${JSON.stringify(value)}`);
  }
  return value;
}

function requirePiece(value: string, field: string): Piece {
  if (!PIECES.includes(value)) {
    throw new InvalidMoveError(`invalid ${field}: ${JSON.stringify(value)}`);
  }
  return value as Piece;
}

function requirePromotion(value: string, field: string): PromotionPiece {
  if (!isPromotionPiece(value)) {
    throw new InvalidMoveError(`invalid ${field} piece: ${JSON.stringify(value)}`);
  }
  return value;
}

function requireSan(value: string): string {
  if (value.length === 0) {
    throw new InvalidMoveError('invalid san: expected a non-empty string');
  }
  return value;
}
