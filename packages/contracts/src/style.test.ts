/**
 * Play styles in the shared contract.
 *
 * The style is a closed enum on the create request (optional, defaulting on
 * the server) and a required field on every game response. These tests pin
 * the vocabulary and the strict schema behaviour on both sides of the wire.
 */

import { describe, expect, it } from 'vitest';

import {
  CONTRACT_VERSION,
  createGameResponseSchema,
  createGameRequestSchema,
  gameStateResponseSchema,
  moveResponseSchema,
} from './api.js';
import { decisionInputSchema } from './chess.js';
import { JEV_STYLES, jevStyleSchema, type JevStyle } from './style.js';

const FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const TOKEN = 'session-token-0123456789';
const MOVE = { id: 'e2e4', san: 'e4', from: 'e2', to: 'e4', piece: 'p' } as const;

function createResponse(style?: unknown): Record<string, unknown> {
  return {
    contractVersion: CONTRACT_VERSION,
    gameId: 'g_contract0001',
    branchId: 'main',
    sessionToken: TOKEN,
    provider: 'mock',
    humanColor: 'white',
    ...(style === undefined ? {} : { style }),
    fen: FEN,
    turn: 'white',
    legalMoves: [MOVE],
    status: { over: false },
  };
}

function stateResponse(style?: unknown): Record<string, unknown> {
  return {
    contractVersion: CONTRACT_VERSION,
    gameId: 'g_contract0001',
    branchId: 'main',
    sessionToken: TOKEN,
    ...(style === undefined ? {} : { style }),
    ply: 0,
    fen: FEN,
    turn: 'white',
    history: [],
    legalMoves: [MOVE],
    status: { over: false },
  };
}

function moveResponse(style?: unknown): Record<string, unknown> {
  return {
    contractVersion: CONTRACT_VERSION,
    gameId: 'g_contract0001',
    branchId: 'main',
    sessionToken: TOKEN,
    ...(style === undefined ? {} : { style }),
    ply: 0,
    fen: FEN,
    turn: 'white',
    history: [],
    legalMoves: [MOVE],
    humanMove: { id: 'e2e4', san: 'e4', from: 'e2', to: 'e4' },
    modelMove: null,
    decision: null,
    alternatives: [],
    status: { over: false },
    timing: { decisionMs: 0, totalMs: 0 },
  };
}

describe('JEV_STYLES', () => {
  it('lists the three styles in order', () => {
    const styles: readonly JevStyle[] = JEV_STYLES;
    expect(styles).toEqual(['balanced', 'defensive', 'aggressive']);
    expect(jevStyleSchema.options).toEqual([...JEV_STYLES]);
  });

  it('accepts each style and refuses anything else', () => {
    for (const style of JEV_STYLES) {
      expect(jevStyleSchema.safeParse(style).success).toBe(true);
    }
    expect(jevStyleSchema.safeParse('random').success).toBe(false);
    expect(jevStyleSchema.safeParse('').success).toBe(false);
    expect(jevStyleSchema.safeParse(null).success).toBe(false);
  });
});

describe('createGameRequestSchema style', () => {
  it('accepts a request without a style', () => {
    const parsed = createGameRequestSchema.safeParse({ provider: 'mock' });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.style).toBeUndefined();
      expect(parsed.data.humanColor).toBe('white');
    }
  });

  it('accepts each style', () => {
    for (const style of JEV_STYLES) {
      const parsed = createGameRequestSchema.safeParse({ provider: 'mock', style });
      expect(parsed.success).toBe(true);
      if (parsed.success) {
        expect(parsed.data.style).toBe(style);
      }
    }
  });

  it('refuses an unknown style', () => {
    const parsed = createGameRequestSchema.safeParse({ provider: 'mock', style: 'reckless' });
    expect(parsed.success).toBe(false);
  });

  it('remains strict about unknown fields alongside style', () => {
    const parsed = createGameRequestSchema.safeParse({
      provider: 'mock',
      style: 'balanced',
      mode: 'extra',
    });
    expect(parsed.success).toBe(false);
  });
});

describe('responses require the style', () => {
  it('accepts a create response with a style and refuses one without it', () => {
    expect(createGameResponseSchema.safeParse(createResponse('aggressive')).success).toBe(true);
    expect(createGameResponseSchema.safeParse(createResponse()).success).toBe(false);
    expect(createGameResponseSchema.safeParse(createResponse('unknown')).success).toBe(false);
  });

  it('accepts a state response with a style and refuses one without it', () => {
    expect(gameStateResponseSchema.safeParse(stateResponse('defensive')).success).toBe(true);
    expect(gameStateResponseSchema.safeParse(stateResponse()).success).toBe(false);
    expect(gameStateResponseSchema.safeParse(stateResponse('unknown')).success).toBe(false);
  });

  it('accepts a move/branch response with a style and refuses one without it', () => {
    expect(moveResponseSchema.safeParse(moveResponse('balanced')).success).toBe(true);
    expect(moveResponseSchema.safeParse(moveResponse()).success).toBe(false);
    expect(moveResponseSchema.safeParse(moveResponse('unknown')).success).toBe(false);
  });
});

describe('decisionInputSchema style', () => {
  const position = {
    fen: FEN,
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
  };

  it('accepts an input without a style for backward compatibility', () => {
    const parsed = decisionInputSchema.safeParse({ position, legalMoves: [MOVE] });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.style).toBeUndefined();
    }
  });

  it('accepts each style and refuses an unknown one', () => {
    for (const style of JEV_STYLES) {
      expect(decisionInputSchema.safeParse({ position, legalMoves: [MOVE], style }).success).toBe(
        true,
      );
    }
    expect(
      decisionInputSchema.safeParse({ position, legalMoves: [MOVE], style: 'unknown' }).success,
    ).toBe(false);
  });
});
