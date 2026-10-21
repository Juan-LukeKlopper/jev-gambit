/**
 * Reading a position out of a FEN.
 *
 * The server is authoritative for the position, so the browser renders the
 * FEN it was given rather than a locally derived board. Parsing the FEN
 * directly keeps rendering independent of the rules layer: a board can be
 * drawn even when the position is not one the local engine would accept.
 */

import type { Color, Piece, Square } from '@jevs-gambit/contracts';

import { fenCellToSquare } from './coordinates.js';

/** A piece on the board. */
export interface BoardPiece {
  readonly color: Color;
  readonly type: Piece;
}

/** A position: every occupied square and the piece standing on it. */
export type BoardMap = ReadonlyMap<Square, BoardPiece>;

const PIECE_TYPES: Readonly<Record<string, Piece>> = {
  p: 'p',
  n: 'n',
  b: 'b',
  r: 'r',
  q: 'q',
  k: 'k',
};

/**
 * Parse the board field of a FEN.
 *
 * Unknown or malformed rows are skipped rather than throwing: a board that is
 * slightly wrong is better than a blank screen, and the server's FEN is
 * validated upstream anyway.
 */
export function parseFenBoard(fen: string): Map<Square, BoardPiece> {
  const board = new Map<Square, BoardPiece>();
  const placement = fen.trim().split(/\s+/)[0] ?? '';
  const rows = placement.split('/');
  if (rows.length !== 8) {
    return board;
  }
  rows.forEach((row, rowIndex) => {
    let col = 0;
    for (const character of row) {
      if (character >= '1' && character <= '8') {
        col += Number(character);
        continue;
      }
      const type = PIECE_TYPES[character.toLowerCase()];
      if (type === undefined) {
        continue;
      }
      const color: Color = character === character.toUpperCase() ? 'white' : 'black';
      if (col >= 0 && col <= 7) {
        board.set(fenCellToSquare({ col, row: rowIndex }), { color, type });
      }
      col += 1;
    }
  });
  return board;
}

/** The piece standing on `square`, if any. */
export function pieceAt(board: BoardMap, square: Square): BoardPiece | undefined {
  return board.get(square);
}

/** Every square occupied by a piece of `color`. */
export function squaresOfColor(board: BoardMap, color: Color): Set<Square> {
  const squares = new Set<Square>();
  for (const [square, piece] of board) {
    if (piece.color === color) {
      squares.add(square);
    }
  }
  return squares;
}
