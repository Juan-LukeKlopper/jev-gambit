/**
 * The structured state, criteria and instructions offered to Jev.
 *
 * These tests pin parity with the Worker's `worker/src/providers/state.ts`:
 * only named position facts, only present move facts, deterministic option
 * ordering, and one direct question per style.
 */

import { createGame } from '@jevs-gambit/chess-core';
import type { DecisionState, LegalMove } from '@jevs-gambit/contracts';
import { describe, expect, it } from 'vitest';

import {
  buildInstructions,
  buildJevCriteria,
  buildStatePayload,
  countMaterial,
  moveCriteria,
} from './prompt.js';

const START_BOARD = [
  'rnbqkbnr',
  'pppppppp',
  '........',
  '........',
  '........',
  '........',
  'PPPPPPPP',
  'RNBQKBNR',
] as const;

const START_STATE: DecisionState = {
  fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  turn: 'white',
  board: [...START_BOARD],
  castling: 'KQkq',
  enPassant: '-',
  halfmoveClock: 0,
  fullmoveNumber: 1,
  recentSan: [],
  inCheck: false,
};

describe('the structured state offered to Jev', () => {
  it('counts material per side and ignores kings', () => {
    expect(countMaterial(START_BOARD)).toEqual({
      white: { pawns: 8, knights: 2, bishops: 2, rooks: 2, queens: 1 },
      black: { pawns: 8, knights: 2, bishops: 2, rooks: 2, queens: 1 },
    });
    expect(
      countMaterial([
        '........',
        '........',
        '........',
        '........',
        '........',
        '........',
        '........',
        'K.......',
      ]),
    ).toEqual({
      white: { pawns: 0, knights: 0, bishops: 0, rooks: 0, queens: 0 },
      black: { pawns: 0, knights: 0, bishops: 0, rooks: 0, queens: 0 },
    });
  });

  it('builds named position facts, including castling, en passant and check', () => {
    const payload = buildStatePayload({
      ...START_STATE,
      turn: 'black',
      inCheck: true,
      castling: 'Kq',
      enPassant: 'e3',
      halfmoveClock: 4,
      fullmoveNumber: 12,
      recentSan: ['e4', 'a5'],
    });

    expect(payload).toEqual({
      sideToMove: 'black',
      inCheck: true,
      board: [...START_BOARD],
      boardLegend: 'rank 8 first, files a to h; uppercase = White, lowercase = Black, . = empty',
      castlingRights: {
        white: { kingside: true, queenside: false },
        black: { kingside: false, queenside: true },
      },
      enPassantTarget: 'e3',
      moveNumber: 12,
      halfmoveClock: 4,
      recentMoves: ['e4', 'a5'],
      material: {
        white: { pawns: 8, knights: 2, bishops: 2, rooks: 2, queens: 1 },
        black: { pawns: 8, knights: 2, bishops: 2, rooks: 2, queens: 1 },
      },
    });
    expect(buildStatePayload(START_STATE).enPassantTarget).toBeNull();
    const { inCheck: _ignored, ...withoutCheck } = START_STATE;
    expect(buildStatePayload(withoutCheck).inCheck).toBe(false);
  });
});

describe('move criteria', () => {
  it('includes only the facts that are present for a quiet move', () => {
    expect(moveCriteria({ id: 'e2e4', san: 'e4', piece: 'p', from: 'e2', to: 'e4' })).toEqual({
      san: 'e4',
      piece: 'pawn',
      from: 'e2',
      to: 'e4',
    });
  });

  it('describes captures, en passant, promotions, castling, check and mate', () => {
    expect(
      moveCriteria({
        id: 'e5d6',
        san: 'exd6',
        piece: 'p',
        from: 'e5',
        to: 'd6',
        capture: 'p',
        flags: ['e'],
      }),
    ).toEqual({
      san: 'exd6',
      piece: 'pawn',
      from: 'e5',
      to: 'd6',
      capture: true,
      capturedPiece: 'pawn',
      enPassant: true,
    });
    expect(
      moveCriteria({ id: 'e5d6', san: 'exd6', piece: 'p', from: 'e5', to: 'd6', flags: ['e'] }),
    ).toMatchObject({ capture: true, capturedPiece: 'pawn', enPassant: true });
    expect(
      moveCriteria({ id: 'e7e8q', san: 'e8=Q+', piece: 'p', from: 'e7', to: 'e8', promotion: 'q' }),
    ).toEqual({
      san: 'e8=Q+',
      piece: 'pawn',
      from: 'e7',
      to: 'e8',
      promotion: 'queen',
      check: true,
    });
    expect(
      moveCriteria({ id: 'e1g1', san: 'O-O', piece: 'k', from: 'e1', to: 'g1', flags: ['K'] }),
    ).toMatchObject({ castling: 'kingside' });
    expect(
      moveCriteria({ id: 'e1c1', san: 'O-O-O', piece: 'k', from: 'e1', to: 'c1', flags: ['Q'] }),
    ).toMatchObject({ castling: 'queenside' });
    expect(
      moveCriteria({
        id: 'd8h4',
        san: 'Qh4#',
        piece: 'q',
        from: 'd8',
        to: 'h4',
        capture: 'p',
      }),
    ).toEqual({
      san: 'Qh4#',
      piece: 'queen',
      from: 'd8',
      to: 'h4',
      capture: true,
      capturedPiece: 'pawn',
      check: true,
      checkmate: true,
    });
  });

  it('orders criteria deterministically by position and move id regardless of input order', () => {
    const chess = createGame();
    const moves = chess.legalMoves();
    const state = chess.decisionState();

    const forward = buildJevCriteria(state, moves);
    const reversed = buildJevCriteria(state, [...moves].reverse());
    expect(Object.keys(forward)).toEqual(Object.keys(reversed));
    expect(Object.keys(forward)).toHaveLength(20);
    expect(forward.e2e4).toEqual(
      moveCriteria(moves.find((move) => move.id === 'e2e4') ?? ({} as LegalMove)),
    );
  });
});

describe('style instructions', () => {
  it('asks one direct question for the side to move in each style', () => {
    expect(buildInstructions(START_STATE)).toBe('Which legal chess move is strongest for White?');
    expect(buildInstructions({ ...START_STATE, turn: 'black' }, 'defensive')).toBe(
      'Which legal chess move is the safest and most defensive for Black?',
    );
    expect(buildInstructions({ ...START_STATE, turn: 'white' }, 'aggressive')).toBe(
      'Which legal chess move is the strongest attacking move for White?',
    );
  });
});
