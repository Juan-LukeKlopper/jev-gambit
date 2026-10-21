/**
 * Piece glyphs.
 *
 * The pieces are drawn with the Unicode chess characters, which are part of
 * the Unicode standard and therefore carry no licence to honour. They are
 * rendered as text, so they stay crisp at any board size.
 *
 * A small fallback is kept for the (rare) systems where no installed font
 * covers the chess block: the piece is then shown as its initial letter,
 * which every font can draw.
 */

import type { Color, Piece } from '@jevs-gambit/contracts';

/** The white chess characters, U+2654 to U+2659. */
export const WHITE_GLYPHS: Readonly<Record<Piece, string>> = {
  k: '♔',
  q: '♕',
  r: '♖',
  b: '♗',
  n: '♘',
  p: '♙',
};

/** The black chess characters, U+265A to U+265F. */
export const BLACK_GLYPHS: Readonly<Record<Piece, string>> = {
  k: '♚',
  q: '♛',
  r: '♜',
  b: '♝',
  n: '♞',
  p: '♟',
};

/** The fallback letters, used when the chess characters are unavailable. */
export const LETTER_GLYPHS: Readonly<Record<Piece, string>> = {
  k: 'K',
  q: 'Q',
  r: 'R',
  b: 'B',
  n: 'N',
  p: 'P',
};

/** The name of each piece, for screen readers. */
export const PIECE_NAMES: Readonly<Record<Piece, string>> = {
  k: 'king',
  q: 'queen',
  r: 'rook',
  b: 'bishop',
  n: 'knight',
  p: 'pawn',
};

/** The character used to draw a piece. */
export function glyphFor(piece: Piece, color: Color, unicode: boolean): string {
  if (unicode) {
    return color === 'white' ? WHITE_GLYPHS[piece] : BLACK_GLYPHS[piece];
  }
  return LETTER_GLYPHS[piece];
}

/** A spoken description of a piece, e.g. "white knight". */
export function pieceLabel(piece: Piece, color: Color): string {
  return `${color} ${PIECE_NAMES[piece]}`;
}
