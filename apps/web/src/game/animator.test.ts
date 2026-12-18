/**
 * What a move does to the board.
 *
 * These tests are about the *effect* of a move, not about how it is
 * animated: a castling move has to move two pieces, an en passant capture
 * has to take the pawn off the square it was standing on, and a promotion
 * has to leave a new piece on the last rank.
 */

import { createGame } from '@jevs-gambit/chess-core';
import type { Square } from '@jevs-gambit/contracts';
import { describe, expect, it } from 'vitest';

import { applyStep, performMove, planMove } from './animator.js';
import type { AnimationBoard, AnimationPiece, MoveHint } from './animator.js';
import { parseFenBoard } from './position.js';

/** A board that remembers where the pieces are. */
class TestBoard implements AnimationBoard {
  readonly pieces = new Map<Square, AnimationPiece>();
  readonly log: string[] = [];

  constructor(fen: string) {
    for (const [square, piece] of parseFenBoard(fen)) {
      this.pieces.set(square, piece);
    }
  }

  pieceAt(square: Square): AnimationPiece | undefined {
    return this.pieces.get(square);
  }

  removeAt(square: Square): Promise<void> {
    this.log.push(`capture ${square}`);
    this.pieces.delete(square);
    return Promise.resolve();
  }

  movePiece(from: Square, to: Square): Promise<void> {
    this.log.push(`slide ${from} ${to}`);
    const piece = this.pieces.get(from);
    if (piece !== undefined) {
      this.pieces.delete(from);
      this.pieces.set(to, piece);
    }
    return Promise.resolve();
  }

  changePiece(square: Square, type: AnimationPiece['type']): Promise<void> {
    this.log.push(`promote ${square} ${type}`);
    const piece = this.pieces.get(square);
    if (piece !== undefined) {
      this.pieces.set(square, { color: piece.color, type });
    }
    return Promise.resolve();
  }

  /** The board as a list of `square piece` pairs, for easy comparison. */
  snapshot(): string[] {
    return [...this.pieces]
      .map(([square, piece]) => `${square} ${piece.color[0]}${piece.type}`)
      .sort();
  }
}

/** The pieces of a board, as `square piece` pairs. */
function pieces(fen: string): string[] {
  return [...parseFenBoard(fen)]
    .map(([square, piece]) => `${square} ${piece.color[0]}${piece.type}`)
    .sort();
}

describe('planMove', () => {
  it('takes the captured piece off the destination square', () => {
    const board = new TestBoard('4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1');

    const steps = planMove({ from: 'e4', to: 'd5', flags: [] }, board);

    expect(steps).toEqual([
      { kind: 'capture', square: 'd5' },
      { kind: 'slide', from: 'e4', to: 'd5' },
    ]);
  });

  it('moves the rook with the king when the king castles', () => {
    const board = new TestBoard('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');

    const steps = planMove({ from: 'e1', to: 'g1', flags: ['K'] }, board);

    expect(steps).toEqual([
      {
        kind: 'castle',
        king: { from: 'e1', to: 'g1' },
        rook: { from: 'h1', to: 'f1' },
      },
    ]);
  });

  it('moves the rook to the d file when the king castles the other way', () => {
    const board = new TestBoard('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');

    const steps = planMove({ from: 'e1', to: 'c1', flags: ['Q'] }, board);

    expect(steps).toEqual([
      {
        kind: 'castle',
        king: { from: 'e1', to: 'c1' },
        rook: { from: 'a1', to: 'd1' },
      },
    ]);
  });

  it('takes the pawn off the square it was standing on when it is taken en passant', () => {
    const board = new TestBoard('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1');

    const steps = planMove({ from: 'e5', to: 'd6', flags: ['e'] }, board);

    expect(steps).toEqual([
      { kind: 'capture', square: 'd5' },
      { kind: 'slide', from: 'e5', to: 'd6' },
    ]);
    expect(steps.some((step) => step.kind === 'capture' && step.square === 'd6')).toBe(false);
  });

  it('promotes the pawn when it reaches the last rank', () => {
    const board = new TestBoard('5k2/4P3/8/8/8/8/8/4K3 w - - 0 1');

    const steps = planMove({ from: 'e7', to: 'e8', promotion: 'n', flags: ['p'] }, board);

    expect(steps).toEqual([
      { kind: 'slide', from: 'e7', to: 'e8' },
      { kind: 'promote', square: 'e8', piece: 'n' },
    ]);
  });
});

describe('performMove', () => {
  it('removes the captured piece and lands the capturing piece on its square', async () => {
    const board = new TestBoard('4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1');

    await performMove(board, { from: 'e4', to: 'd5', flags: [] });

    expect(board.pieceAt('d5')).toEqual({ color: 'white', type: 'p' });
    expect(board.pieceAt('e4')).toBeUndefined();
    expect(board.pieceAt('d5')?.color).toBe('white');
    expect(board.snapshot()).toEqual(pieces('4k3/8/8/3P4/8/8/8/4K3 w - - 0 1'));
  });

  it('moves two pieces when the king castles', async () => {
    const board = new TestBoard('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');

    await performMove(board, { from: 'e1', to: 'g1', flags: ['K'] });

    expect(board.pieceAt('g1')).toEqual({ color: 'white', type: 'k' });
    expect(board.pieceAt('f1')).toEqual({ color: 'white', type: 'r' });
    expect(board.pieceAt('e1')).toBeUndefined();
    expect(board.pieceAt('h1')).toBeUndefined();
    expect(board.log).toEqual(['slide e1 g1', 'slide h1 f1']);
    expect(board.snapshot()).toEqual(pieces('r3k2r/8/8/8/8/8/8/R4RK1 w kq - 0 1'));
  });

  it('takes the pawn off its own square when the capture is en passant', async () => {
    const board = new TestBoard('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1');

    await performMove(board, { from: 'e5', to: 'd6', flags: ['e'] });

    expect(board.pieceAt('d5')).toBeUndefined();
    expect(board.pieceAt('d6')).toEqual({ color: 'white', type: 'p' });
    expect(board.pieceAt('e5')).toBeUndefined();
    expect(board.log).toEqual(['capture d5', 'slide e5 d6']);
    expect(board.snapshot()).toEqual(pieces('4k3/8/3P4/8/8/8/8/4K3 w - - 0 1'));
  });

  it('captures a piece and promotes on the last rank', async () => {
    const board = new TestBoard('3r3k/4P3/8/8/8/8/8/4K3 w - - 0 1');

    const steps = planMove({ from: 'e7', to: 'd8', promotion: 'q', flags: ['p'] }, board);
    expect(steps).toEqual([
      { kind: 'capture', square: 'd8' },
      { kind: 'slide', from: 'e7', to: 'd8' },
      { kind: 'promote', square: 'd8', piece: 'q' },
    ]);

    await performMove(board, { from: 'e7', to: 'd8', promotion: 'q', flags: ['p'] });

    expect(board.pieceAt('d8')).toEqual({ color: 'white', type: 'q' });
    expect(board.pieceAt('e7')).toBeUndefined();
    expect(board.log).toEqual(['capture d8', 'slide e7 d8', 'promote d8 q']);
    expect(board.snapshot()).toEqual(pieces('3Q3k/8/8/8/8/8/8/4K3 w - - 0 1'));
  });

  it('leaves the chosen piece on the last rank when a pawn promotes', async () => {
    const board = new TestBoard('5k2/4P3/8/8/8/8/8/4K3 w - - 0 1');

    await performMove(board, { from: 'e7', to: 'e8', promotion: 'q', flags: ['p'] });

    expect(board.pieceAt('e8')).toEqual({ color: 'white', type: 'q' });
    expect(board.pieceAt('e7')).toBeUndefined();
    expect(board.snapshot()).toEqual(pieces('4Qk/8/8/8/8/8/8/4K3 w - - 0 1'));
  });

  it('has the same effect however long the movement takes', async () => {
    const quick = new TestBoard('4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1');
    const slow = new TestBoard('4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1');

    const hint: MoveHint = { from: 'e4', to: 'd5', flags: [] };
    await performMove(quick, hint);
    await performMove(slow, hint);

    expect(slow.snapshot()).toEqual(quick.snapshot());
  });

  it('starts the attacker slide while the captured piece is still toppling', async () => {
    const board = new DeferredBoard('4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1');

    const move = performMove(board, { from: 'e4', to: 'd5', flags: [] });

    // Both steps have started before either animation has resolved, and the
    // captured piece is already gone from the board.
    expect(board.log).toEqual(['capture d5', 'slide e4 d5']);
    expect(board.pieceAt('d5')).toEqual({ color: 'white', type: 'p' });

    board.releaseCapture?.();
    board.releaseSlide?.();
    await move;

    expect(board.snapshot()).toEqual(pieces('4k3/8/8/3P4/8/8/8/4K3 w - - 0 1'));
  });
});

/** A board whose capture and slide animations wait until the test ends them. */
class DeferredBoard extends TestBoard {
  releaseCapture: (() => void) | null = null;
  releaseSlide: (() => void) | null = null;

  override removeAt(square: Square): Promise<void> {
    this.log.push(`capture ${square}`);
    this.pieces.delete(square);
    return new Promise<void>((resolve) => {
      this.releaseCapture = resolve;
    });
  }

  override movePiece(from: Square, to: Square): Promise<void> {
    this.log.push(`slide ${from} ${to}`);
    const piece = this.pieces.get(from);
    if (piece !== undefined) {
      this.pieces.delete(from);
      this.pieces.set(to, piece);
    }
    return new Promise<void>((resolve) => {
      this.releaseSlide = resolve;
    });
  }
}

describe('applyStep', () => {
  it('does nothing to a square that holds no piece', async () => {
    const board = new TestBoard('4k3/8/8/8/8/8/8/4K3 w - - 0 1');

    await applyStep(board, { kind: 'promote', square: 'e4', piece: 'q' });

    expect(board.log).toEqual([]);
    expect(board.snapshot()).toEqual(pieces('4k3/8/8/8/8/8/8/4K3 w - - 0 1'));
  });
});

describe('the flags the rules engine uses', () => {
  it('flags a kingside castle with K', () => {
    const game = createGame('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');

    const castle = game.legalMoves().find((move) => move.id === 'e1g1');

    expect(castle?.flags).toEqual(['K']);
  });

  it('flags a queenside castle with Q', () => {
    const game = createGame('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');

    const castle = game.legalMoves().find((move) => move.id === 'e1c1');

    expect(castle?.flags).toEqual(['Q']);
  });

  it('flags an en passant capture with e', () => {
    const game = createGame('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1');

    const capture = game.legalMoves().find((move) => move.id === 'e5d6');

    expect(capture?.flags).toEqual(['e']);
  });

  it('flags a promotion with p', () => {
    const game = createGame('5k2/4P3/8/8/8/8/8/4K3 w - - 0 1');

    const promotion = game.legalMoves().find((move) => move.id === 'e7e8q');

    expect(promotion?.flags).toEqual(['p']);
  });

  it('gives a capture no flag of its own', () => {
    const game = createGame('4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1');

    const capture = game.legalMoves().find((move) => move.id === 'e4d5');

    expect(capture?.flags).toBeUndefined();
    expect(capture?.capture).toBe('p');
  });
});
