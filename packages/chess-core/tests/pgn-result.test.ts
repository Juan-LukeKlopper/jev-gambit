/**
 * The PGN result token.
 *
 * A PGN carries the result twice - in the `Result` tag and as the last token
 * of the movetext - and the two must agree. The token itself comes from the
 * rules layer, which knows the result but not how the game ended; the
 * *termination* comes from the server, which knows how it ended but not the
 * rules.
 */

import { describe, expect, it } from 'vitest';

import { createGame } from '../src/game.js';
import { buildPgn, pgnResult } from '../src/pgn.js';
import { Chess } from 'chess.js';

/** Black is checkmated: White won. */
const WHITE_WINS = 'r1bqkb1r/pppp1Qpp/2n2n2/4p3/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 0 4';

/** White is checkmated: Black won. */
const BLACK_WINS = 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3';

describe('pgnResult', () => {
  it('names a win by White', () => {
    expect(pgnResult('white')).toBe('1-0');
  });

  it('names a win by Black', () => {
    expect(pgnResult('black')).toBe('0-1');
  });

  it('names a draw', () => {
    expect(pgnResult('draw')).toBe('1/2-1/2');
  });

  it('names an unfinished game', () => {
    expect(pgnResult(undefined)).toBe('*');
  });
});

describe('the exported result', () => {
  it('writes the result of a game White won into both places', () => {
    const game = createGame(WHITE_WINS);

    expect(game.status.result).toBe('white');
    expect(game.pgn()).toContain('[Result "1-0"]');
    expect(game.pgn().trimEnd().endsWith('1-0')).toBe(true);
  });

  it('writes the result of a game Black won into both places', () => {
    const game = createGame(BLACK_WINS);

    expect(game.status.result).toBe('black');
    expect(game.pgn()).toContain('[Result "0-1"]');
    expect(game.pgn().trimEnd().endsWith('0-1')).toBe(true);
  });

  it('writes the result of a draw into both places', () => {
    const game = createGame('8/8/8/4k3/8/8/4K3/8 w - - 0 1');

    expect(game.status.result).toBe('draw');
    expect(game.pgn()).toContain('[Result "1/2-1/2"]');
    expect(game.pgn().trimEnd().endsWith('1/2-1/2')).toBe(true);
  });

  it('writes no result for a game that is still being played', () => {
    const game = createGame();

    expect(game.status.result).toBeUndefined();
    expect(game.pgn()).toContain('[Result "*"]');
    expect(game.pgn().trimEnd().endsWith('*')).toBe(true);
  });
});

describe('buildPgn', () => {
  it('writes the given result into the header and the movetext together', () => {
    const chess = new Chess();
    chess.move('e4');
    chess.move('e5');

    const pgn = buildPgn(chess, 'white');

    expect(pgn).toContain('[Result "1-0"]');
    expect(pgn.trimEnd().endsWith('1-0')).toBe(true);
    expect(pgn).toContain('1. e4 e5');
  });
});
