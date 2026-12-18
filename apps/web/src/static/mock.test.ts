/**
 * The browser's deterministic mock provider.
 *
 * It must choose exactly as the Worker's mock does, from the same candidate
 * set and with no network call, so the free demo behaves identically in the
 * static and server builds.
 */

import { createGame } from '@jevs-gambit/chess-core';
import { describe, expect, it } from 'vitest';

import { decideMock, mockDecisionKey, stableHash, MOCK_DEFAULT_MODEL } from './mock.js';

describe('the deterministic mock', () => {
  it('hashes strings with 32-bit FNV-1a', () => {
    expect(stableHash('')).toBe(0x811c9dc5);
    expect(stableHash('hello')).toBe(0x4f9f2cab);
    expect(mockDecisionKey('fen', ['e2e4', 'd2d4'])).toBe('fen|d2d4,e2e4');
  });

  it('chooses from the legal set and produces a normalised distribution', () => {
    const chess = createGame();
    const moves = chess.legalMoves();
    const decision = decideMock(chess.fen, moves);

    expect(decision.model).toBe(MOCK_DEFAULT_MODEL);
    expect(moves.some((move) => move.id === decision.selectedId)).toBe(true);
    expect(Object.keys(decision.probabilities).sort()).toEqual(moves.map((move) => move.id).sort());
    const total = Object.values(decision.probabilities).reduce((sum, value) => sum + value, 0);
    expect(total).toBeCloseTo(1, 5);
    expect(decision.confidence).toBe(decision.probabilities[decision.selectedId]);
    expect(decision.latencyMs).toBeGreaterThanOrEqual(0);

    // Candidate order never changes the decision, and probabilities agree
    // apart from floating-point summation order.
    const reordered = decideMock(chess.fen, [...moves].reverse());
    expect(reordered.selectedId).toBe(decision.selectedId);
    for (const [id, probability] of Object.entries(decision.probabilities)) {
      expect(reordered.probabilities[id]).toBeCloseTo(probability, 12);
    }
  });

  it('keeps an allowed requested model and falls back for an unknown one', () => {
    const chess = createGame();
    const moves = chess.legalMoves();
    expect(decideMock(chess.fen, moves, 'mock').model).toBe('mock');
    expect(decideMock(chess.fen, moves, 'not-a-model').model).toBe(MOCK_DEFAULT_MODEL);
  });

  it('refuses to invent a move when there are no legal moves', () => {
    const chess = createGame();
    expect(() => decideMock(chess.fen, [])).toThrow(/no legal moves/);
  });
});
