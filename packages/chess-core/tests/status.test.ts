/**
 * Terminal states, claimable draws and the status model.
 */

import { gameStatusSchema } from '@jevs-gambit/contracts';
import { describe, expect, it } from 'vitest';

import { createGame } from '../src/index.js';

/** Fool's mate: White is checkmated on the move. */
const CHECKMATE_FEN = 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3';

/** White Qf7 and Kg6 hem the black king on h8 in. */
const STALEMATE_FEN = '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1';

describe('automatic terminations', () => {
  it('reports checkmate with the winner', () => {
    const game = createGame(CHECKMATE_FEN);
    const status = game.status;

    expect(status.over).toBe(true);
    expect(status.result).toBe('black');
    expect(status.termination).toEqual({ kind: 'checkmate', automatic: true, winner: 'black' });
    expect(gameStatusSchema.safeParse(status).success).toBe(true);
  });

  it('reports stalemate as a draw', () => {
    const game = createGame(STALEMATE_FEN);
    const status = game.status;

    expect(status.over).toBe(true);
    expect(status.result).toBe('draw');
    expect(status.termination).toEqual({ kind: 'stalemate', automatic: true });
    expect(gameStatusSchema.safeParse(status).success).toBe(true);
  });

  it('reports insufficient material as a draw', () => {
    const kingVersusKing = createGame('8/8/8/4k3/8/8/4K3/8 w - - 0 1');
    expect(kingVersusKing.status.over).toBe(true);
    expect(kingVersusKing.status.result).toBe('draw');
    expect(kingVersusKing.status.termination).toEqual({
      kind: 'insufficient-material',
      automatic: true,
    });

    const kingAndBishop = createGame('8/8/8/4k3/8/8/4KB2/8 w - - 0 1');
    expect(kingAndBishop.status.termination?.kind).toBe('insufficient-material');
  });

  it('does not report a draw when material is sufficient', () => {
    const game = createGame('8/8/8/4k3/8/8/4KQ2/8 w - - 0 1');
    expect(game.status.over).toBe(false);
    expect(game.status.termination).toBeUndefined();
  });

  it('ends the game automatically at the seventy-five move rule', () => {
    const game = createGame('r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 150 100');
    const status = game.status;

    expect(status.over).toBe(true);
    expect(status.result).toBe('draw');
    expect(status.termination).toEqual({ kind: 'seventy-five-move-rule', automatic: true });
    expect(gameStatusSchema.safeParse(status).success).toBe(true);
    expect(game.legalMoves()).toHaveLength(0);
  });
});

describe('claimable draws', () => {
  it('reports the fifty move rule as claimable without ending the game', () => {
    const game = createGame('r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 100 60');
    const status = game.status;

    expect(status.over).toBe(false);
    expect(status.result).toBeUndefined();
    expect(status.termination).toBeUndefined();
    expect(status.claimable).toEqual({ threefoldRepetition: false, fiftyMoveRule: true });
    expect(gameStatusSchema.safeParse(status).success).toBe(true);
  });

  it('does not claim the fifty move rule before the hundredth half-move', () => {
    const game = createGame('r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 99 60');
    expect(game.status.claimable?.fiftyMoveRule).toBe(false);
    expect(game.status.over).toBe(false);
  });

  it('reports threefold repetition as claimable without ending the game', () => {
    const game = createGame();
    for (const move of ['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1', 'f6g8']) {
      const outcome = game.moveById(move);
      expect(outcome.ok, move).toBe(true);
    }

    const status = game.status;
    expect(status.over).toBe(false);
    expect(status.result).toBeUndefined();
    expect(status.termination).toBeUndefined();
    expect(status.claimable?.threefoldRepetition).toBe(true);
    expect(gameStatusSchema.safeParse(status).success).toBe(true);
  });

  it('does not report a repetition before the position has occurred three times', () => {
    const game = createGame();
    for (const move of ['g1f3', 'g8f6', 'f3g1', 'f6g8']) {
      expect(game.moveById(move).ok).toBe(true);
    }

    expect(game.status.claimable?.threefoldRepetition).toBe(false);
    expect(game.status.over).toBe(false);
  });

  it('uses the whole history, not a truncated window, to detect a repetition', () => {
    const game = createGame();
    for (const move of ['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1', 'f6g8']) {
      expect(game.moveById(move).ok).toBe(true);
    }

    // The repetition is eight plies back; a window of two plies would miss it.
    expect(game.status.claimable?.threefoldRepetition).toBe(true);
    expect(game.history()).toHaveLength(8);
  });

  it('keeps the repetition count when the history and the PGN are inspected', () => {
    const game = createGame();
    for (const move of ['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1', 'f6g8']) {
      expect(game.moveById(move).ok).toBe(true);
    }
    expect(game.status.claimable?.threefoldRepetition).toBe(true);

    expect(game.pgn()).toContain('1. Nf3 Nf6');
    expect(game.status.claimable?.threefoldRepetition).toBe(true);

    expect(game.history()).toHaveLength(8);
    expect(game.sanHistory()).toHaveLength(8);
    expect(game.status.claimable?.threefoldRepetition).toBe(true);
    expect(game.fen).toBe('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 8 5');
  });
});

describe('terminal positions', () => {
  it('offers no legal moves once the game is over', () => {
    const checkmate = createGame(CHECKMATE_FEN);
    expect(checkmate.legalMoves()).toHaveLength(0);
    expect(checkmate.legalMoveIds()).toHaveLength(0);
    expect(checkmate.hasLegalMoveId('e2e3')).toBe(false);

    const stalemate = createGame(STALEMATE_FEN);
    expect(stalemate.legalMoves()).toHaveLength(0);

    const insufficient = createGame('8/8/8/4k3/8/8/4K3/8 w - - 0 1');
    expect(insufficient.legalMoves()).toHaveLength(0);
  });

  it('refuses every move once the game is over', () => {
    const game = createGame(CHECKMATE_FEN);
    expect(game.move({ from: 'e2', to: 'e3' })).toEqual({ ok: false, reason: 'illegal-move' });
    expect(game.moveById('e2e3')).toEqual({ ok: false, reason: 'unknown-move' });
  });
});

describe('status shape', () => {
  it('always reports the claimable draws', () => {
    const game = createGame();
    expect(game.status).toEqual({
      over: false,
      claimable: { threefoldRepetition: false, fiftyMoveRule: false },
    });
    expect(gameStatusSchema.safeParse(game.status).success).toBe(true);
  });

  it('reflects a check without ending the game', () => {
    // The black queen on a5 checks the white king along a5-b4-c3-d2-e1.
    const game = createGame('rnbqkbnr/pppppppp/8/q7/8/8/PPP1PPPP/RNBQKBNR w KQkq - 0 1');
    expect(game.isCheck).toBe(true);
    expect(game.status.over).toBe(false);
    expect(game.status.termination).toBeUndefined();
    expect(game.legalMoveIds()).toContain('b1c3');
  });
});
