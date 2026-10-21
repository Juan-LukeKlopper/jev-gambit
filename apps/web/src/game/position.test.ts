/**
 * Reading a position out of a FEN.
 */

import { describe, expect, it } from 'vitest';

import { parseFenBoard, pieceAt, squaresOfColor } from './position.js';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

describe('parseFenBoard', () => {
  it('reads the starting position', () => {
    const board = parseFenBoard(START_FEN);

    expect(board.size).toBe(32);
    expect(pieceAt(board, 'a1')).toEqual({ color: 'white', type: 'r' });
    expect(pieceAt(board, 'a8')).toEqual({ color: 'black', type: 'r' });
    expect(pieceAt(board, 'e1')).toEqual({ color: 'white', type: 'k' });
    expect(pieceAt(board, 'e8')).toEqual({ color: 'black', type: 'k' });
    expect(pieceAt(board, 'd1')).toEqual({ color: 'white', type: 'q' });
    expect(pieceAt(board, 'b1')).toEqual({ color: 'white', type: 'n' });
    expect(pieceAt(board, 'c1')).toEqual({ color: 'white', type: 'b' });
    expect(pieceAt(board, 'e2')).toEqual({ color: 'white', type: 'p' });
    expect(pieceAt(board, 'e4')).toBeUndefined();
  });

  it('reads a position after a move', () => {
    const board = parseFenBoard('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2');

    expect(pieceAt(board, 'e5')).toEqual({ color: 'black', type: 'p' });
    expect(pieceAt(board, 'e4')).toEqual({ color: 'white', type: 'p' });
    expect(board.size).toBe(32);
  });

  it('reads a position with empty squares and skips what it cannot read', () => {
    const board = parseFenBoard('8/8/8/8/8/8/8/8 w - - 0 1');
    expect(board.size).toBe(0);

    const broken = parseFenBoard('not a fen');
    expect(broken.size).toBe(0);
  });

  it('lists the squares of one colour', () => {
    const board = parseFenBoard(START_FEN);
    const white = squaresOfColor(board, 'white');

    expect(white.size).toBe(16);
    expect(white.has('e1')).toBe(true);
    expect(white.has('e8')).toBe(false);
  });
});
