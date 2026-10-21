/**
 * Move identifiers, move application and atomicity.
 */

import { legalMoveSchema, moveIdSchema, playedMoveSchema } from '@jevs-gambit/contracts';
import { describe, expect, it } from 'vitest';

import { createGame, toLegalMove } from '../src/index.js';

describe('opening moves', () => {
  it('offers the twenty opening moves with unique, schema-valid identifiers', () => {
    const game = createGame();
    const moves = game.legalMoves();

    expect(moves).toHaveLength(20);
    expect(game.legalMoveIds()).toHaveLength(20);

    const ids = moves.map((move) => move.id);
    expect(new Set(ids).size).toBe(ids.length);

    for (const move of moves) {
      expect(moveIdSchema.safeParse(move.id).success).toBe(true);
      expect(legalMoveSchema.safeParse(move).success).toBe(true);
    }

    expect(ids).toContain('e2e4');
    expect(ids).toContain('e2e3');
    expect(ids).toContain('g1f3');
    expect(ids).not.toContain('e2e5');
  });

  it('plays a move and reports the resulting position', () => {
    const game = createGame();
    const outcome = game.move({ from: 'e2', to: 'e4' });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) {
      return;
    }
    expect(outcome.move).toEqual({ id: 'e2e4', san: 'e4', from: 'e2', to: 'e4' });
    expect(game.fen).toBe('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1');
    expect(game.turn).toBe('black');
    expect(game.history()).toHaveLength(1);
    expect(game.sanHistory()).toEqual(['e4']);
  });

  it('plays a move by identifier', () => {
    const game = createGame();
    const outcome = game.moveById('e2e4');

    expect(outcome.ok).toBe(true);
    expect(game.legalMoveIds()).not.toContain('e2e4');
  });

  it('reports unknown identifiers as unknown moves', () => {
    const game = createGame();

    for (const id of ['e2e5', 'e2e4q', 'nonsense', '', 'E2E4', 'e2e4x']) {
      const outcome = game.moveById(id);
      expect(outcome, id).toEqual({ ok: false, reason: 'unknown-move' });
    }
  });

  it('answers hasLegalMoveId consistently with the candidate set', () => {
    const game = createGame();
    expect(game.hasLegalMoveId('e2e4')).toBe(true);
    expect(game.hasLegalMoveId('e2e5')).toBe(false);
  });

  it('keeps identifiers unique and schema-valid in every position', () => {
    const positions = [
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
      '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1',
      'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1',
      'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8',
      'r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10',
      '8/P6k/8/8/8/8/8/7K w - - 0 1',
    ];

    for (const fen of positions) {
      const game = createGame(fen);
      const ids = game.legalMoveIds();
      const moves = game.legalMoves();

      expect(new Set(ids).size, fen).toBe(ids.length);
      expect(moves.length, fen).toBe(ids.length);
      for (const id of ids) {
        expect(moveIdSchema.safeParse(id).success, `${fen}: ${id}`).toBe(true);
      }
      for (const move of moves) {
        expect(legalMoveSchema.safeParse(move).success, `${fen}: ${move.id}`).toBe(true);
      }
    }
  });
});

describe('illegal moves', () => {
  it('refuses a move that is not legal in the position', () => {
    const game = createGame();
    const outcome = game.move({ from: 'e2', to: 'e5' });

    expect(outcome).toEqual({ ok: false, reason: 'illegal-move' });
  });

  it('refuses a move from a square that does not exist', () => {
    const game = createGame();
    expect(game.move({ from: 'z9', to: 'e4' })).toEqual({ ok: false, reason: 'illegal-move' });
    expect(game.move({ from: 'e2', to: '' })).toEqual({ ok: false, reason: 'illegal-move' });
  });

  it('refuses a move that would leave the king in check', () => {
    const game = createGame('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3');
    // White is already mated; every candidate is refused.
    expect(game.legalMoves()).toHaveLength(0);
    expect(game.move({ from: 'e2', to: 'e3' })).toEqual({ ok: false, reason: 'illegal-move' });
  });
});

describe('atomicity', () => {
  it('leaves the game untouched when a move is refused', () => {
    const game = createGame();
    game.move({ from: 'e2', to: 'e4' });

    const before = {
      fen: game.fen,
      turn: game.turn,
      isCheck: game.isCheck,
      status: game.status,
      history: game.history(),
      sanHistory: game.sanHistory(),
      legalMoves: game.legalMoves(),
    };

    expect(game.move({ from: 'e2', to: 'e5' })).toEqual({ ok: false, reason: 'illegal-move' });
    expect(game.moveById('e7e4')).toEqual({ ok: false, reason: 'unknown-move' });
    expect(game.move({ from: 'a7', to: 'a5', promotion: 'q' })).toEqual({
      ok: false,
      reason: 'promotion-invalid',
    });

    expect(game.fen).toBe(before.fen);
    expect(game.turn).toBe(before.turn);
    expect(game.isCheck).toBe(before.isCheck);
    expect(game.status).toEqual(before.status);
    expect(game.history()).toEqual(before.history);
    expect(game.sanHistory()).toEqual(before.sanHistory);
    expect(game.legalMoves()).toEqual(before.legalMoves);
  });

  it('leaves the game untouched when an unknown identifier is played', () => {
    const game = createGame();
    const fen = game.fen;

    expect(game.moveById('e2e5')).toEqual({ ok: false, reason: 'unknown-move' });

    expect(game.fen).toBe(fen);
    expect(game.history()).toHaveLength(0);
  });
});

describe('promotion', () => {
  const promotionFen = '8/P6k/8/8/8/8/8/7K w - - 0 1';

  it('offers four distinct candidates for a promoting pawn', () => {
    const game = createGame(promotionFen);
    const ids = game.legalMoveIds();

    expect(ids).toContain('a7a8q');
    expect(ids).toContain('a7a8r');
    expect(ids).toContain('a7a8b');
    expect(ids).toContain('a7a8n');
    expect(new Set(ids).size).toBe(ids.length);

    const promoting = game.legalMoves().filter((move) => move.from === 'a7' && move.to === 'a8');
    expect(promoting).toHaveLength(4);
    for (const move of promoting) {
      expect(move.promotion).toBeDefined();
      expect(move.flags).toContain('p');
      expect(moveIdSchema.safeParse(move.id).success).toBe(true);
    }
  });

  it('requires a promotion piece', () => {
    const game = createGame(promotionFen);
    expect(game.move({ from: 'a7', to: 'a8' })).toEqual({
      ok: false,
      reason: 'promotion-required',
    });
    expect(game.fen).toBe(promotionFen);
  });

  it('promotes to a queen', () => {
    const game = createGame(promotionFen);
    const outcome = game.move({ from: 'a7', to: 'a8', promotion: 'q' });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) {
      return;
    }
    expect(outcome.move).toEqual({
      id: 'a7a8q',
      san: 'a8=Q',
      from: 'a7',
      to: 'a8',
      promotion: 'q',
    });
    expect(game.fen).toBe('Q7/7k/8/8/8/8/8/7K b - - 0 1');
  });

  it('promotes to a rook, a bishop and a knight', () => {
    for (const [piece, expected] of [
      ['r', 'R7'],
      ['b', 'B7'],
      ['n', 'N7'],
    ] as const) {
      const game = createGame(promotionFen);
      const outcome = game.move({ from: 'a7', to: 'a8', promotion: piece });

      expect(outcome.ok, piece).toBe(true);
      expect(game.fen.split('/')[0], piece).toBe(expected);
      expect(game.history()[0]?.promotion, piece).toBe(piece);
      expect(game.history()[0]?.id, piece).toBe(`a7a8${piece}`);
    }
  });

  it('refuses a promotion on a move that does not promote', () => {
    const game = createGame();
    expect(game.move({ from: 'e2', to: 'e4', promotion: 'q' })).toEqual({
      ok: false,
      reason: 'promotion-invalid',
    });
    expect(game.move({ from: 'g1', to: 'f3', promotion: 'n' })).toEqual({
      ok: false,
      reason: 'promotion-invalid',
    });
  });

  it('refuses a promotion piece outside q/r/b/n', () => {
    const game = createGame(promotionFen);
    const outcome = game.move({
      from: 'a7',
      to: 'a8',
      promotion: 'k' as unknown as 'q',
    });
    expect(outcome).toEqual({ ok: false, reason: 'promotion-invalid' });
  });
});

describe('toLegalMove', () => {
  it('converts a verbose engine move into a contract move', () => {
    const move = toLegalMove({
      from: 'e7',
      to: 'e8',
      san: 'e8=Q+',
      piece: 'p',
      promotion: 'q',
      captured: 'r',
      flags: 'np',
    });

    expect(move).toEqual({
      id: 'e7e8q',
      san: 'e8=Q+',
      from: 'e7',
      to: 'e8',
      piece: 'p',
      promotion: 'q',
      capture: 'r',
      flags: ['p'],
    });
    expect(legalMoveSchema.safeParse(move).success).toBe(true);
  });

  it('accepts flags as an array as well as as a string', () => {
    const move = toLegalMove({
      from: 'e1',
      to: 'g1',
      san: 'O-O',
      piece: 'k',
      flags: ['K'],
    });

    expect(move.flags).toEqual(['K']);
    expect(move.id).toBe('e1g1');
  });

  it('rejects a description that cannot be represented', () => {
    expect(() => toLegalMove({ from: 'e9', to: 'e4', san: 'e4', piece: 'p' })).toThrow();
    expect(() => toLegalMove({ from: 'e2', to: 'e4', san: 'e4', piece: 'x' })).toThrow();
    expect(() =>
      toLegalMove({ from: 'e7', to: 'e8', san: 'e8=Q', piece: 'p', promotion: 'k' }),
    ).toThrow();
  });
});

describe('history', () => {
  it('records every move played, in order', () => {
    const game = createGame();
    game.move({ from: 'e2', to: 'e4' });
    game.move({ from: 'e7', to: 'e5' });
    game.move({ from: 'g1', to: 'f3' });

    expect(game.history()).toEqual([
      { id: 'e2e4', san: 'e4', from: 'e2', to: 'e4' },
      { id: 'e7e5', san: 'e5', from: 'e7', to: 'e5' },
      { id: 'g1f3', san: 'Nf3', from: 'g1', to: 'f3' },
    ]);
    expect(game.sanHistory()).toEqual(['e4', 'e5', 'Nf3']);
  });

  it('produces a history the contract accepts', () => {
    const game = createGame('8/P6k/8/8/8/8/8/7K w - - 0 1');
    game.move({ from: 'a7', to: 'a8', promotion: 'n' });
    game.move({ from: 'h7', to: 'h6' });

    for (const played of game.history()) {
      expect(playedMoveSchema.safeParse(played).success, played.id).toBe(true);
    }
  });
});
