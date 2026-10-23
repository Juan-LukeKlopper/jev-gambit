/**
 * The FEN helpers.
 *
 * The engine owns the position; these helpers only read the fields of the
 * FEN it renders. Their job is to be literal about what the fields say and
 * to refuse a position they cannot read, because a half-read FEN would
 * silently produce a wrong answer somewhere further down.
 */

import { describe, expect, it } from 'vitest';

import { InvalidPositionError } from '../src/errors.js';
import { boardRows, halfmoveClock, parseFen } from '../src/fen.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

describe('parseFen', () => {
  it('reads every field of a complete FEN', () => {
    const parsed = parseFen(START);

    expect(parsed).toEqual({
      placement: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR',
      turn: 'white',
      castling: 'KQkq',
      enPassant: '-',
      halfmove: 0,
      fullmove: 1,
    });
  });

  it('reads the side to move as a colour', () => {
    expect(parseFen('8/8/8/8/8/8/8/8 b - - 0 1').turn).toBe('black');
    expect(parseFen('8/8/8/8/8/8/8/8 w - - 0 1').turn).toBe('white');
  });

  it('reads "no castling rights" as the empty string, never as a dash', () => {
    const parsed = parseFen('8/8/8/8/8/8/8/8 w - - 0 1');

    expect(parsed.castling).toBe('');
    expect(parsed.castling).not.toBe('-');
  });

  it('keeps the en passant target square as it is written', () => {
    expect(parseFen('8/8/8/3k4/3Pp3/8/8/3K4 b - d3 0 1').enPassant).toBe('d3');
  });

  it('defaults the counters when the FEN stops after the en passant field', () => {
    const parsed = parseFen('8/8/8/8/8/8/8/8 w - -');

    expect(parsed.halfmove).toBe(0);
    expect(parsed.fullmove).toBe(1);
  });

  it('tolerates extra whitespace between the fields', () => {
    const parsed = parseFen('  8/8/8/8/8/8/8/8   w   -   -   3   7  ');

    expect(parsed.turn).toBe('white');
    expect(parsed.halfmove).toBe(3);
    expect(parsed.fullmove).toBe(7);
  });

  it('refuses a FEN that is missing the side to move', () => {
    expect(() => parseFen('8/8/8/8/8/8/8/8')).toThrow(InvalidPositionError);
    expect(() => parseFen('8/8/8/8/8/8/8/8 w')).toThrow(InvalidPositionError);
    expect(() => parseFen('8/8/8/8/8/8/8/8 w KQkq')).toThrow(InvalidPositionError);
  });

  it('refuses an empty FEN', () => {
    expect(() => parseFen('')).toThrow(InvalidPositionError);
  });
});

describe('halfmoveClock', () => {
  it('reads the half-move clock of a complete FEN', () => {
    expect(halfmoveClock('8/8/8/8/8/8/8/8 w - - 37 12')).toBe(37);
    expect(halfmoveClock('8/8/8/8/8/8/8/8 w - - 0 1')).toBe(0);
  });

  it('reports no clock when the FEN has no half-move field', () => {
    expect(halfmoveClock('8/8/8/8/8/8/8/8 w - -')).toBe(0);
    expect(halfmoveClock('8/8/8/8/8/8/8/8')).toBe(0);
    expect(halfmoveClock('')).toBe(0);
  });

  it('reports no clock when the half-move field is not a number', () => {
    expect(halfmoveClock('8/8/8/8/8/8/8/8 w - - abc 1')).toBe(0);
  });
});

describe('boardRows', () => {
  it('expands the digits into empty squares', () => {
    expect(boardRows('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR')).toEqual([
      'rnbqkbnr',
      'pppppppp',
      '........',
      '........',
      '........',
      '........',
      'PPPPPPPP',
      'RNBQKBNR',
    ]);
  });

  it('keeps rank eight first', () => {
    const rows = boardRows('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR');

    expect(rows[0]).toBe('rnbqkbnr');
    expect(rows[7]).toBe('RNBQKBNR');
  });

  it('refuses a placement that does not have eight ranks', () => {
    expect(() => boardRows('8/8/8/8/8/8/8')).toThrow(InvalidPositionError);
  });

  it('refuses a placement whose rank is not eight squares wide', () => {
    expect(() => boardRows('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBN')).toThrow(
      InvalidPositionError,
    );
    expect(() => boardRows('rnbqkbnrr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR')).toThrow(
      InvalidPositionError,
    );
  });

  it('names the placement it refused', () => {
    try {
      boardRows('8/8');
      expect.unreachable('boardRows should have refused the placement');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(InvalidPositionError);
      expect((error as InvalidPositionError).fen).toBe('8/8');
      expect((error as InvalidPositionError).reason).toBe('invalid-fen');
    }
  });
});
