/**
 * Board geometry.
 *
 * Three coordinate systems are in play, and mixing them up is the classic
 * source of "the board is upside down" bugs:
 *
 *  1. **Algebraic squares** — `e4`. The only system the rules layer speaks.
 *  2. **FEN cells** — `{ col, row }` where `col` is the file (`a` = 0) and
 *     `row` is the FEN row (rank 8 = row 0, rank 1 = row 7). This is the
 *     order the FEN board field is written in.
 *  3. **Screen cells** — `{ col, row }` where row 0 is the *top* of the
 *     board as the player sees it.
 *
 * The board is always square and always eight cells wide; only the mapping
 * between the systems changes when the board is flipped.
 */

import type { Square } from '@jevs-gambit/contracts';

/** Which colour sits at the bottom of the board. */
export type Orientation = 'white' | 'black';

/** A cell in a board grid: column (file) and row, both zero-based. */
export interface BoardCell {
  readonly col: number;
  readonly row: number;
}

const FILE_LETTERS = 'abcdefgh';
const SQUARE_PATTERN = /^[a-h][1-8]$/;

/** Whether `value` is an algebraic square such as `e4`. */
export function isSquare(value: string): value is Square {
  return SQUARE_PATTERN.test(value);
}

/** The FEN cell of an algebraic square. Rank 8 is row 0. */
export function squareToFenCell(square: Square): BoardCell {
  const col = square.charCodeAt(0) - 'a'.charCodeAt(0);
  const rank = Number(square.slice(1));
  return { col, row: 8 - rank };
}

/** The algebraic square of a FEN cell. */
export function fenCellToSquare(cell: BoardCell): Square {
  const file = FILE_LETTERS.charAt(cell.col);
  const rank = 8 - cell.row;
  return `${file}${rank}`;
}

/**
 * The screen cell of a FEN cell.
 *
 * With White at the bottom the FEN order is already the screen order. With
 * Black at the bottom the board is rotated by half a turn.
 */
export function fenCellToScreen(cell: BoardCell, orientation: Orientation): BoardCell {
  if (orientation === 'white') {
    return { col: cell.col, row: cell.row };
  }
  return { col: 7 - cell.col, row: 7 - cell.row };
}

/** The FEN cell of a screen cell. The inverse of {@link fenCellToScreen}. */
export function screenToFenCell(cell: BoardCell, orientation: Orientation): BoardCell {
  return fenCellToScreen(cell, orientation);
}

/** The screen cell of an algebraic square. */
export function squareToScreen(square: Square, orientation: Orientation): BoardCell {
  return fenCellToScreen(squareToFenCell(square), orientation);
}

/** The algebraic square of a screen cell. */
export function screenToSquare(cell: BoardCell, orientation: Orientation): Square {
  return fenCellToSquare(screenToFenCell(cell, orientation));
}

/**
 * Move a screen cell by a number of files and ranks.
 *
 * Returns `null` when the move would leave the board, so callers can refuse
 * to wrap around.
 */
export function shiftScreenCell(
  cell: BoardCell,
  deltaCol: number,
  deltaRow: number,
): BoardCell | null {
  const col = cell.col + deltaCol;
  const row = cell.row + deltaRow;
  if (col < 0 || col > 7 || row < 0 || row > 7) {
    return null;
  }
  return { col, row };
}

/** The file index of a square: `a` is 0, `h` is 7. */
export function fileOf(square: Square): number {
  return square.charCodeAt(0) - 'a'.charCodeAt(0);
}

/** The rank of a square: 1 to 8. */
export function rankOf(square: Square): number {
  return Number(square.slice(1));
}

/** The square at a file index and a rank. */
export function squareAt(file: number, rank: number): Square {
  return `${FILE_LETTERS.charAt(file)}${rank}`;
}

/** The centre of a cell in board pixels, for a board of `size` pixels. */
export function cellCentre(cell: BoardCell, size: number): { x: number; y: number } {
  return { x: cell.col * size + size / 2, y: cell.row * size + size / 2 };
}

/** The top-left corner of a cell in board pixels, for a board of `size` pixels. */
export function cellOrigin(cell: BoardCell, size: number): { x: number; y: number } {
  return { x: cell.col * size, y: cell.row * size };
}
