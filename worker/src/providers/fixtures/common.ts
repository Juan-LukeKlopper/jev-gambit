/**
 * Shared fixtures: one real position and the candidate set the server would
 * offer for it.
 *
 * The position is after 1. e4 — Black to move, the starting position with
 * White's e-pawn advanced. The candidate list is a representative subset of
 * Black's 23 legal moves in that position.
 */

import type { DecisionInput, DecisionState, LegalMove } from '@jevs-gambit/contracts';

/** The position after 1. e4, with Black to move. */
export const TEST_POSITION: DecisionState = {
  fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1',
  turn: 'black',
  board: [
    'rnbqkbnr',
    'pppppppp',
    '........',
    '........',
    '....P...',
    '........',
    'PPPP.PPP',
    'RNBQKBNR',
  ],
  castling: 'KQkq',
  enPassant: 'e3',
  halfmoveClock: 0,
  fullmoveNumber: 1,
  recentSan: ['e4'],
  inCheck: false,
};

/** The candidates the server offers for {@link TEST_POSITION}. */
export const TEST_CANDIDATES: readonly LegalMove[] = [
  { id: 'c7c5', san: 'c5', from: 'c7', to: 'c5', piece: 'p' },
  { id: 'e7e5', san: 'e5', from: 'e7', to: 'e5', piece: 'p' },
  { id: 'g8f6', san: 'Nf6', from: 'g8', to: 'f6', piece: 'n' },
  { id: 'b8c6', san: 'Nc6', from: 'b8', to: 'c6', piece: 'n' },
  { id: 'd7d5', san: 'd5', from: 'd7', to: 'd5', piece: 'p' },
  { id: 'f8c5', san: 'Bc5', from: 'f8', to: 'c5', piece: 'b' },
];

/** The candidate identifiers, in the order the server lists them. */
export const CANDIDATE_IDS: readonly string[] = TEST_CANDIDATES.map((move) => move.id);

/** A legal move that is deliberately *not* in the offered candidate set. */
export const UNOFFERED_MOVE_ID = 'h7h5';

/** The decision input an adapter is given. */
export const TEST_INPUT: DecisionInput = {
  position: TEST_POSITION,
  legalMoves: [...TEST_CANDIDATES],
};

/**
 * Builds a decision input for a position that differs only in its move
 * counters. Used to check that the mock provider is position-sensitive.
 */
export function inputWithMoveNumber(moveNumber: number): DecisionInput {
  const position: DecisionState = {
    ...TEST_POSITION,
    fen: `${TEST_POSITION.fen.slice(0, TEST_POSITION.fen.length - 1)}${moveNumber}`,
    fullmoveNumber: moveNumber,
  };
  return { position, legalMoves: [...TEST_CANDIDATES] };
}
