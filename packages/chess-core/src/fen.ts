/**
 * FEN helpers.
 *
 * The engine is the authority on positions, but the decision state and the
 * PGN headers both need the raw fields of a FEN, and those fields are read
 * here rather than re-derived.
 */

import type { Color } from '@jevs-gambit/contracts';

import { InvalidPositionError } from './errors.js';

/** The fields of a FEN, as this package needs them. */
export interface ParsedFen {
  /** The piece placement field, e.g. `rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR`. */
  readonly placement: string;
  /** The side to move. */
  readonly turn: Color;
  /** Castling rights, `KQkq`; empty when the side has no rights. */
  readonly castling: string;
  /** The en passant target square, or `-`. */
  readonly enPassant: string;
  /** The halfmove clock: half-moves since the last capture or pawn move. */
  readonly halfmove: number;
  /** The fullmove number. */
  readonly fullmove: number;
}

/** Parse the fields of a FEN. */
export function parseFen(fen: string): ParsedFen {
  const parts = fen.trim().split(/\s+/);
  const placement = parts[0];
  const turn = parts[1];
  const castling = parts[2];
  const enPassant = parts[3];
  const halfmove = parts[4];
  const fullmove = parts[5];

  if (
    placement === undefined ||
    turn === undefined ||
    castling === undefined ||
    enPassant === undefined
  ) {
    throw new InvalidPositionError(fen);
  }

  return {
    placement,
    turn: turn === 'b' ? 'black' : 'white',
    castling: castling === '-' ? '' : castling,
    enPassant,
    halfmove: halfmove === undefined ? 0 : Number.parseInt(halfmove, 10),
    fullmove: fullmove === undefined ? 1 : Number.parseInt(fullmove, 10),
  };
}

/**
 * The halfmove clock of a FEN: the number of half-moves since the last
 * capture or pawn move.
 *
 * This is the fifth field of a FEN, and it is the counter the fifty and
 * seventy-five move rules are measured against.
 */
export function halfmoveClock(fen: string): number {
  const raw = fen.split(' ')[4];
  if (raw === undefined) {
    return 0;
  }
  const value = Number.parseInt(raw, 10);
  return Number.isNaN(value) ? 0 : value;
}

/**
 * The board as eight rows of eight characters, rank 8 first.
 *
 * Upper case is White, lower case is Black and `.` is an empty square.
 */
export function boardRows(placement: string): string[] {
  const rows: string[] = [];
  for (const rank of placement.split('/')) {
    let row = '';
    for (const character of rank) {
      if (character >= '1' && character <= '8') {
        row += '.'.repeat(Number.parseInt(character, 10));
      } else {
        row += character;
      }
    }
    rows.push(row);
  }
  if (rows.length !== 8 || rows.some((row) => row.length !== 8)) {
    throw new InvalidPositionError(placement);
  }
  return rows;
}
