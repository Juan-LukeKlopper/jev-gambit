/**
 * The decision state: the exact object the server hands to a provider.
 */

import { decisionStateSchema } from '@jevs-gambit/contracts';
import { describe, expect, it } from 'vitest';

import { createGame } from '../src/index.js';

describe('decisionState', () => {
  it('describes the opening position', () => {
    const game = createGame();
    const state = game.decisionState();

    expect(state).toEqual({
      fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      turn: 'white',
      board: [
        'rnbqkbnr',
        'pppppppp',
        '........',
        '........',
        '........',
        '........',
        'PPPPPPPP',
        'RNBQKBNR',
      ],
      castling: 'KQkq',
      enPassant: '-',
      halfmoveClock: 0,
      fullmoveNumber: 1,
      recentSan: [],
      inCheck: false,
    });
    expect(decisionStateSchema.safeParse(state).success).toBe(true);
  });

  it('validates against the contract for a variety of positions', () => {
    const positions = [
      'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
      '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1',
      'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8',
      '8/P6k/8/8/8/8/8/7K w - - 0 1',
      '6k1/8/8/r4pPK/8/8/8/8 w - f6 0 1',
    ];

    for (const fen of positions) {
      const game = createGame(fen);
      const state = game.decisionState();
      expect(decisionStateSchema.safeParse(state).success, fen).toBe(true);
    }
  });

  it('reports an empty castling field when there are no rights', () => {
    const game = createGame('4k3/8/8/8/8/8/8/4K3 w - - 0 1');
    const state = game.decisionState();

    expect(state.castling).toBe('');
    expect(decisionStateSchema.safeParse(state).success).toBe(true);
  });

  it('keeps the recent moves, oldest first', () => {
    const game = createGame();
    game.move({ from: 'e2', to: 'e4' });
    game.move({ from: 'e7', to: 'e5' });
    game.move({ from: 'g1', to: 'f3' });

    expect(game.decisionState().recentSan).toEqual(['e4', 'e5', 'Nf3']);
    expect(game.decisionState(2).recentSan).toEqual(['e5', 'Nf3']);
    expect(game.decisionState(1).recentSan).toEqual(['Nf3']);
    expect(game.decisionState(0).recentSan).toEqual([]);
  });

  it('never reports more than sixteen recent moves', () => {
    const game = createGame();
    for (let index = 0; index < 5; index += 1) {
      game.move({ from: 'g1', to: 'f3' });
      game.move({ from: 'g8', to: 'f6' });
      game.move({ from: 'f3', to: 'g1' });
      game.move({ from: 'f6', to: 'g8' });
    }

    const state = game.decisionState(100);
    expect(state.recentSan.length).toBeLessThanOrEqual(16);
    expect(decisionStateSchema.safeParse(state).success).toBe(true);
  });

  it('defaults to eight recent moves', () => {
    const game = createGame();
    for (let index = 0; index < 3; index += 1) {
      game.move({ from: 'g1', to: 'f3' });
      game.move({ from: 'g8', to: 'f6' });
      game.move({ from: 'f3', to: 'g1' });
      game.move({ from: 'f6', to: 'g8' });
    }

    expect(game.decisionState().recentSan).toHaveLength(8);
  });

  it('falls back to the default for a nonsensical limit', () => {
    const game = createGame();
    for (let index = 0; index < 3; index += 1) {
      game.move({ from: 'g1', to: 'f3' });
      game.move({ from: 'g8', to: 'f6' });
      game.move({ from: 'f3', to: 'g1' });
      game.move({ from: 'f6', to: 'g8' });
    }

    expect(game.decisionState(Number.NaN).recentSan).toHaveLength(8);
    expect(game.decisionState(-5).recentSan).toEqual([]);
    expect(game.decisionState(2.7).recentSan).toHaveLength(2);
    expect(decisionStateSchema.safeParse(game.decisionState(Number.NaN)).success).toBe(true);
  });

  it('follows the position as the game is played', () => {
    const game = createGame();
    game.move({ from: 'e2', to: 'e4' });

    const state = game.decisionState();
    expect(state.turn).toBe('black');
    expect(state.fen).toBe(game.fen);
    expect(state.board[4]).toBe('....P...');
    expect(state.halfmoveClock).toBe(0);
    expect(state.fullmoveNumber).toBe(1);
  });

  it('counts the halfmove clock and the fullmove number', () => {
    const game = createGame();
    game.move({ from: 'e2', to: 'e4' });
    game.move({ from: 'e7', to: 'e5' });
    game.move({ from: 'g1', to: 'f3' });

    const state = game.decisionState();
    expect(state.halfmoveClock).toBe(1);
    expect(state.fullmoveNumber).toBe(2);
  });

  it('reports whether the side to move is in check', () => {
    // Fool's mate: Black's queen on h4 checks White's king on e1.
    const game = createGame('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3');

    expect(game.isCheck).toBe(true);
    expect(game.decisionState().inCheck).toBe(true);
  });
});
