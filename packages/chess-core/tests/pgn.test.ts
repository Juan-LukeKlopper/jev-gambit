/**
 * Portable Game Notation export.
 */

import { describe, expect, it } from 'vitest';

import { createGame } from '../src/index.js';

describe('pgn', () => {
  it('exports the seven tag roster and the movetext', () => {
    const game = createGame();
    game.move({ from: 'e2', to: 'e4' });
    game.move({ from: 'e7', to: 'e5' });
    game.move({ from: 'g1', to: 'f3' });

    const pgn = game.pgn();

    expect(pgn).toContain('[Event "?"]');
    expect(pgn).toContain('[Site "?"]');
    expect(pgn).toContain('[Date "????.??.??"]');
    expect(pgn).toContain('[Round "?"]');
    expect(pgn).toContain('[White "?"]');
    expect(pgn).toContain('[Black "?"]');
    expect(pgn).toContain('[Result "*"]');
    expect(pgn).toContain('1. e4 e5 2. Nf3');
    expect(pgn.trimEnd().endsWith('*')).toBe(true);
  });

  it('does not claim a set-up when the game starts from the standard position', () => {
    const pgn = createGame().pgn();
    expect(pgn).not.toContain('[SetUp');
    expect(pgn).not.toContain('[FEN');
  });

  it('records the starting position when the game does not start from the standard position', () => {
    const startFen = 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1';
    const game = createGame(startFen);
    game.move({ from: 'e1', to: 'g1' });

    const pgn = game.pgn();
    expect(pgn).toContain('[SetUp "1"]');
    expect(pgn).toContain(`[FEN "${startFen}"]`);
    expect(pgn).toContain('1. O-O');
  });

  it('agrees with the result of the game', () => {
    const game = createGame('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3');
    const pgn = game.pgn();

    expect(pgn).toContain('[Result "0-1"]');
    expect(pgn.trimEnd().endsWith('0-1')).toBe(true);
  });

  it('reports a draw for an automatically drawn game', () => {
    const game = createGame('8/8/8/4k3/8/8/4K3/8 w - - 0 1');
    const pgn = game.pgn();

    expect(pgn).toContain('[Result "1/2-1/2"]');
    expect(pgn.trimEnd().endsWith('1/2-1/2')).toBe(true);
  });

  it('exports the whole line', () => {
    const game = createGame();
    for (const move of ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5']) {
      expect(game.moveById(move).ok).toBe(true);
    }

    const pgn = game.pgn();
    expect(pgn).toContain('1. e4 e5 2. Nf3 Nc6 3. Bb5');
  });
});
