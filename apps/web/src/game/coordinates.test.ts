/**
 * Board geometry: algebraic squares, FEN cells and screen cells.
 */

import { describe, expect, it } from 'vitest';

import {
  cellCentre,
  cellOrigin,
  fenCellToSquare,
  fenCellToScreen,
  fileOf,
  isSquare,
  rankOf,
  screenToFenCell,
  screenToSquare,
  shiftScreenCell,
  squareAt,
  squareToFenCell,
  squareToScreen,
} from './coordinates.js';

describe('squares and cells', () => {
  it('maps a square to its FEN cell, with rank eight on row zero', () => {
    expect(squareToFenCell('a8')).toEqual({ col: 0, row: 0 });
    expect(squareToFenCell('h8')).toEqual({ col: 7, row: 0 });
    expect(squareToFenCell('a1')).toEqual({ col: 0, row: 7 });
    expect(squareToFenCell('e4')).toEqual({ col: 4, row: 4 });
    expect(squareToFenCell('h1')).toEqual({ col: 7, row: 7 });
  });

  it('maps a FEN cell back to its square', () => {
    for (const square of ['a1', 'b2', 'e4', 'g6', 'h8', 'a8', 'h1']) {
      expect(fenCellToSquare(squareToFenCell(square))).toBe(square);
    }
  });

  it('reads the file and the rank of a square', () => {
    expect(fileOf('a1')).toBe(0);
    expect(fileOf('h8')).toBe(7);
    expect(rankOf('a1')).toBe(1);
    expect(rankOf('h8')).toBe(8);
    expect(squareAt(0, 1)).toBe('a1');
    expect(squareAt(7, 8)).toBe('h8');
  });

  it('recognises squares', () => {
    expect(isSquare('e4')).toBe(true);
    expect(isSquare('e9')).toBe(false);
    expect(isSquare('z1')).toBe(false);
    expect(isSquare('')).toBe(false);
  });
});

describe('orientation', () => {
  it('puts White at the bottom by default', () => {
    // With White at the bottom, rank one is the bottom row and the a-file is
    // on the left.
    expect(squareToScreen('a1', 'white')).toEqual({ col: 0, row: 7 });
    expect(squareToScreen('h1', 'white')).toEqual({ col: 7, row: 7 });
    expect(squareToScreen('a8', 'white')).toEqual({ col: 0, row: 0 });
    expect(squareToScreen('e4', 'white')).toEqual({ col: 4, row: 4 });
  });

  it('rotates the board by half a turn for Black', () => {
    expect(squareToScreen('a1', 'black')).toEqual({ col: 7, row: 0 });
    expect(squareToScreen('h1', 'black')).toEqual({ col: 0, row: 0 });
    expect(squareToScreen('a8', 'black')).toEqual({ col: 7, row: 7 });
    expect(squareToScreen('e4', 'black')).toEqual({ col: 3, row: 3 });
  });

  it('round-trips a square through the screen in both orientations', () => {
    const squares = ['a1', 'b3', 'e4', 'f5', 'h8', 'a8', 'h1'];
    for (const square of squares) {
      expect(screenToSquare(squareToScreen(square, 'white'), 'white')).toBe(square);
      expect(screenToSquare(squareToScreen(square, 'black'), 'black')).toBe(square);
    }
  });

  it('turns a screen cell back into a FEN cell', () => {
    expect(screenToFenCell({ col: 0, row: 7 }, 'white')).toEqual({ col: 0, row: 7 });
    expect(screenToFenCell({ col: 0, row: 7 }, 'black')).toEqual({ col: 7, row: 0 });
    expect(fenCellToScreen({ col: 7, row: 0 }, 'black')).toEqual({ col: 0, row: 7 });
  });
});

describe('cursor movement', () => {
  it('moves inside the board and refuses to leave it', () => {
    expect(shiftScreenCell({ col: 3, row: 3 }, 1, 0)).toEqual({ col: 4, row: 3 });
    expect(shiftScreenCell({ col: 0, row: 0 }, -1, 0)).toBeNull();
    expect(shiftScreenCell({ col: 7, row: 7 }, 0, 1)).toBeNull();
  });
});

describe('pixel geometry', () => {
  it('places a cell in pixels', () => {
    expect(cellOrigin({ col: 2, row: 3 }, 80)).toEqual({ x: 160, y: 240 });
    expect(cellCentre({ col: 0, row: 0 }, 80)).toEqual({ x: 40, y: 40 });
  });
});
