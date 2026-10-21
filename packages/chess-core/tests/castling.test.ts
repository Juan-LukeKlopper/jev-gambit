/**
 * Castling: both sides, obstructions, attacked squares and lost rights.
 */

import { describe, expect, it } from 'vitest';

import { createGame } from '../src/index.js';

describe('castling', () => {
  it('allows both sides to castle', () => {
    const white = createGame('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
    const whiteMoves = white.legalMoves().filter((move) => move.piece === 'k');
    expect(whiteMoves.map((move) => move.id)).toEqual(expect.arrayContaining(['e1g1', 'e1c1']));

    const black = createGame('r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1');
    const blackMoves = black.legalMoves().filter((move) => move.piece === 'k');
    expect(blackMoves.map((move) => move.id)).toEqual(expect.arrayContaining(['e8g8', 'e8c8']));
  });

  it('moves the rook as well as the king', () => {
    const game = createGame('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
    expect(game.move({ from: 'e1', to: 'c1' }).ok).toBe(true);

    // King on c1, rook on d1, h1 rook untouched.
    expect(game.fen).toBe('r3k2r/8/8/8/8/8/8/2KR3R b kq - 1 1');
    expect(game.history()[0]?.san).toBe('O-O-O');
  });

  it('reports the castle flags on the candidate', () => {
    const game = createGame('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
    const moves = game.legalMoves();

    const kingside = moves.find((move) => move.id === 'e1g1');
    const queenside = moves.find((move) => move.id === 'e1c1');
    expect(kingside?.flags).toEqual(['K']);
    expect(queenside?.flags).toEqual(['Q']);
  });

  it('refuses to castle through an attacked square', () => {
    // The black rook on f8 covers f1, which the king must cross.
    const game = createGame('k4r2/8/8/8/8/8/8/R3K2R w KQ - 0 1');
    const ids = game.legalMoveIds();

    expect(ids).not.toContain('e1g1');
    expect(ids).toContain('e1c1');
    expect(game.move({ from: 'e1', to: 'g1' })).toEqual({ ok: false, reason: 'illegal-move' });
  });

  it('refuses to castle into check', () => {
    // The black rook on g8 covers g1, where the king would land.
    const game = createGame('k5r1/8/8/8/8/8/8/R3K2R w KQ - 0 1');
    const ids = game.legalMoveIds();

    expect(ids).not.toContain('e1g1');
    expect(ids).toContain('e1c1');
    expect(game.move({ from: 'e1', to: 'g1' })).toEqual({ ok: false, reason: 'illegal-move' });
  });

  it('refuses to castle when the squares are occupied', () => {
    const game = createGame('k7/8/8/8/8/8/8/R3K1NR w KQ - 0 1');
    const ids = game.legalMoveIds();

    expect(ids).not.toContain('e1g1');
    expect(ids).toContain('e1c1');
  });

  it('loses the rights when the king moves', () => {
    const game = createGame('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
    expect(game.move({ from: 'e1', to: 'f1' }).ok).toBe(true);

    expect(game.fen.split(' ')[2]).toBe('kq');
    expect(game.legalMoveIds()).not.toContain('e1g1');
    expect(game.legalMoveIds()).not.toContain('e1c1');
  });

  it('loses the right of the rook that moved', () => {
    const game = createGame('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
    expect(game.move({ from: 'a1', to: 'a2' }).ok).toBe(true);

    // The queenside right is gone; the kingside right is untouched.
    expect(game.fen.split(' ')[2]).toBe('Kkq');

    expect(game.move({ from: 'a8', to: 'b8' }).ok).toBe(true);
    expect(game.legalMoveIds()).not.toContain('e1c1');
    expect(game.legalMoveIds()).toContain('e1g1');
  });

  it('keeps the rights of the side that did not move', () => {
    const game = createGame('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
    expect(game.move({ from: 'e1', to: 'g1' }).ok).toBe(true);

    // White has castled and lost both of its rights; Black still has both.
    expect(game.fen.split(' ')[2]).toBe('kq');
    const black = game.legalMoves().filter((move) => move.piece === 'k');
    expect(black.map((move) => move.id)).toContain('e8c8');
  });
});
