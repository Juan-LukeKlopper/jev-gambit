/**
 * En passant, including the case where the capture would expose the king.
 */

import { describe, expect, it } from 'vitest';

import { createGame } from '../src/index.js';

/** White to play, the black pawn has just played f7-f5, exf6 is available. */
const EN_PASSANT_FEN = 'rnbqkbnr/ppp1p1pp/8/3pPp2/8/8/PPPP1PPP/RNBQKBNR w KQkq f6 0 3';

describe('en passant', () => {
  it('offers the en passant capture', () => {
    const game = createGame(EN_PASSANT_FEN);
    const ids = game.legalMoveIds();

    expect(ids).toContain('e5f6');
    const move = game.legalMoves().find((candidate) => candidate.id === 'e5f6');
    expect(move?.flags).toEqual(['e']);
    expect(move?.capture).toBe('p');
    expect(move?.san).toBe('exf6');
  });

  it('plays the en passant capture', () => {
    const game = createGame(EN_PASSANT_FEN);
    const outcome = game.move({ from: 'e5', to: 'f6' });

    expect(outcome.ok).toBe(true);
    expect(game.fen).toBe('rnbqkbnr/ppp1p1pp/5P2/3p4/8/8/PPPP1PPP/RNBQKBNR b KQkq - 0 3');
    expect(game.history()[0]?.id).toBe('e5f6');
  });

  it('offers no en passant capture once the window has closed', () => {
    const game = createGame(EN_PASSANT_FEN);
    expect(game.move({ from: 'g1', to: 'f3' }).ok).toBe(true);

    expect(game.legalMoveIds()).not.toContain('e5f6');
  });

  it('refuses an en passant capture that would expose the king', () => {
    // White king h5, white pawn g5, black pawn f5, black rook a5. Capturing
    // en passant clears the fifth rank and leaves the white king in check.
    const game = createGame('6k1/8/8/r4pPK/8/8/8/8 w - f6 0 1');
    const fen = game.fen;

    expect(game.legalMoveIds()).not.toContain('g5f6');
    expect(game.move({ from: 'g5', to: 'f6' })).toEqual({ ok: false, reason: 'illegal-move' });
    expect(game.fen).toBe(fen);
  });

  it('reports the en passant target square in the decision state', () => {
    const game = createGame(EN_PASSANT_FEN);
    expect(game.decisionState().enPassant).toBe('f6');
  });

  it('reports no en passant target square when none is available', () => {
    const game = createGame();
    expect(game.decisionState().enPassant).toBe('-');
  });
});
