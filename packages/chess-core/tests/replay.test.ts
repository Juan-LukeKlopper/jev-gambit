/**
 * Replay, cloning and the typed errors.
 */

import { describe, expect, it } from 'vitest';

import {
  createGame,
  InvalidPositionError,
  replayGame,
  ReplayError,
  type ChessGame,
  type ReplayMove,
} from '../src/index.js';

const LINE: ReplayMove[] = [
  { from: 'e2', to: 'e4' },
  { from: 'e7', to: 'e5' },
  { from: 'g1', to: 'f3' },
  { from: 'b8', to: 'c6' },
  { from: 'f1', to: 'b5' },
];

describe('replayGame', () => {
  it('rebuilds a game with an identical position and history', () => {
    const game = createGame();
    for (const move of LINE) {
      expect(game.move(move).ok).toBe(true);
    }

    const replayed = replayGame(
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      game.history().map((played) => ({
        from: played.from,
        to: played.to,
        promotion: played.promotion,
      })),
    );

    expect(replayed.fen).toBe(game.fen);
    expect(replayed.history()).toEqual(game.history());
    expect(replayed.sanHistory()).toEqual(game.sanHistory());
    expect(replayed.legalMoves()).toEqual(game.legalMoves());
    expect(replayed.status).toEqual(game.status);
  });

  it('rebuilds a game that started from a non-standard position', () => {
    const startFen = 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1';
    const game = createGame(startFen);
    const line: ReplayMove[] = [
      { from: 'e1', to: 'g1' },
      { from: 'e8', to: 'c8' },
    ];
    for (const move of line) {
      expect(game.move(move).ok, `${move.from}${move.to}`).toBe(true);
    }

    const replayed = replayGame(startFen, line);

    expect(replayed.fen).toBe(game.fen);
    expect(replayed.history()).toEqual(game.history());
  });

  it('rebuilds a line that contains a promotion', () => {
    const game = createGame('8/P6k/8/8/8/8/8/7K w - - 0 1');
    expect(game.move({ from: 'a7', to: 'a8', promotion: 'n' }).ok).toBe(true);

    const replayed = replayGame('8/P6k/8/8/8/8/8/7K w - - 0 1', [
      { from: 'a7', to: 'a8', promotion: 'n' },
    ]);

    expect(replayed.fen).toBe(game.fen);
    expect(replayed.history()).toEqual(game.history());
  });

  it('preserves repetition detection across a replay', () => {
    const game = createGame();
    const shuffle: ReplayMove[] = [
      { from: 'g1', to: 'f3' },
      { from: 'g8', to: 'f6' },
      { from: 'f3', to: 'g1' },
      { from: 'f6', to: 'g8' },
      { from: 'g1', to: 'f3' },
      { from: 'g8', to: 'f6' },
      { from: 'f3', to: 'g1' },
      { from: 'f6', to: 'g8' },
    ];
    for (const move of shuffle) {
      expect(game.move(move).ok).toBe(true);
    }
    expect(game.status.claimable?.threefoldRepetition).toBe(true);

    const replayed = replayGame(
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      shuffle,
    );
    expect(replayed.status.claimable?.threefoldRepetition).toBe(true);
  });

  it('throws a typed error for an illegal move instead of skipping it', () => {
    expect(() =>
      replayGame('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', [
        { from: 'e2', to: 'e4' },
        { from: 'e7', to: 'e4' },
      ]),
    ).toThrow(ReplayError);

    try {
      replayGame('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', [
        { from: 'e2', to: 'e4' },
        { from: 'e7', to: 'e4' },
      ]);
      expect.unreachable('the replay should have failed');
    } catch (error) {
      expect(error).toBeInstanceOf(ReplayError);
      const failure = error as ReplayError;
      expect(failure.reason).toBe('illegal-move');
      expect(failure.index).toBe(1);
      expect(failure.failure).toBe('illegal-move');
      expect(failure.move).toEqual({ from: 'e7', to: 'e4' });
    }
  });

  it('throws a typed error for a move that needs a promotion', () => {
    expect(() => replayGame('8/P6k/8/8/8/8/8/7K w - - 0 1', [{ from: 'a7', to: 'a8' }])).toThrow(
      ReplayError,
    );
  });
});

describe('invalid positions', () => {
  it('throws a typed error for a malformed FEN', () => {
    for (const fen of [
      'not a fen',
      '9/8/8/8/8/8/8/8 w - - 0 1',
      '8/8/8/8/8/8/8/8 w - - 0 1',
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1 1',
      '8/8/8/8/8/8/8/P3k3 w - - 0 1',
    ]) {
      expect(() => createGame(fen), fen).toThrow(InvalidPositionError);
    }
  });

  it('reports the rejected FEN on the error', () => {
    try {
      createGame('not a fen');
      expect.unreachable('the position should have been rejected');
    } catch (error) {
      expect(error).toBeInstanceOf(InvalidPositionError);
      expect((error as InvalidPositionError).fen).toBe('not a fen');
      expect((error as InvalidPositionError).reason).toBe('invalid-fen');
    }
  });

  it('rejects an invalid starting position in a replay', () => {
    expect(() => replayGame('not a fen', [])).toThrow(InvalidPositionError);
  });
});

describe('clone', () => {
  it('returns an independent copy of the game', () => {
    const game = createGame();
    for (const move of LINE) {
      expect(game.move(move).ok).toBe(true);
    }

    const copy = game.clone();
    expect(copy.fen).toBe(game.fen);
    expect(copy.history()).toEqual(game.history());

    const outcome = copy.move({ from: 'd7', to: 'd5' });
    expect(outcome.ok).toBe(true);

    expect(copy.fen).not.toBe(game.fen);
    expect(game.fen).toBe('r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3');
    expect(game.history()).toHaveLength(LINE.length);
    expect(copy.history()).toHaveLength(LINE.length + 1);
  });

  it('keeps the repetition history of the clone', () => {
    const game = createGame();
    const shuffle: ReplayMove[] = [
      { from: 'g1', to: 'f3' },
      { from: 'g8', to: 'f6' },
      { from: 'f3', to: 'g1' },
      { from: 'f6', to: 'g8' },
      { from: 'g1', to: 'f3' },
      { from: 'g8', to: 'f6' },
      { from: 'f3', to: 'g1' },
      { from: 'f6', to: 'g8' },
    ];
    for (const move of shuffle) {
      expect(game.move(move).ok).toBe(true);
    }

    const copy = game.clone();
    expect(copy.status.claimable?.threefoldRepetition).toBe(true);
    expect(copy.history()).toHaveLength(8);
  });

  it('does not let the clone affect the original', () => {
    const game: ChessGame = createGame();
    const copy = game.clone();

    copy.move({ from: 'e2', to: 'e4' });
    expect(game.fen).toBe('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    expect(game.history()).toHaveLength(0);
  });
});
