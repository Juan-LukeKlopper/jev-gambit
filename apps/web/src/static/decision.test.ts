/**
 * Turning a provider decision into the timeline record shown to the player.
 */

import type { LegalMove } from '@jevs-gambit/contracts';
import { describe, expect, it } from 'vitest';

import { ApiError } from '../api/errors.js';
import {
  buildAlternatives,
  buildDecisionSummary,
  MAX_ALTERNATIVES,
  resolveSelectedMove,
} from './decision.js';

function fakeMoves(count: number): LegalMove[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `m${index}`,
    san: `m${index}`,
    piece: 'p',
    from: 'a2',
    to: 'a3',
  })) as unknown as LegalMove[];
}

function expectApiError(action: () => unknown, code: string, status: number): ApiError {
  let caught: unknown;
  try {
    action();
  } catch (error: unknown) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ApiError);
  const error = caught as ApiError;
  expect(error.code).toBe(code);
  expect(error.status).toBe(status);
  return error;
}

describe('resolving a model choice', () => {
  it('returns the offered move with that exact identifier', () => {
    const moves = fakeMoves(3);
    expect(resolveSelectedMove(moves, 'm1')).toBe(moves[1]);
  });

  it('fails closed for an identifier that was never offered', () => {
    const error = expectApiError(
      () => resolveSelectedMove(fakeMoves(3), 'not-offered'),
      'invalid-provider-selection',
      502,
    );
    expect(error.message).toContain('not among the legal moves');
  });
});

describe('building alternatives', () => {
  it('excludes the selected move, clamps probabilities and sorts by preference', () => {
    const moves = fakeMoves(5);
    const alternatives = buildAlternatives(moves, 'm4', {
      m4: 0.8,
      m0: 2,
      m1: -1,
      m2: Number.NaN,
      m3: 0.5,
    });
    expect(alternatives).toEqual([
      { id: 'm0', san: 'm0', probability: 1 },
      { id: 'm3', san: 'm3', probability: 0.5 },
      { id: 'm1', san: 'm1', probability: 0 },
      { id: 'm2', san: 'm2', probability: 0 },
    ]);
  });

  it('treats a missing distribution as zero preference and caps the list', () => {
    const alternatives = buildAlternatives(fakeMoves(MAX_ALTERNATIVES + 3), 'm0', undefined);
    expect(alternatives).toHaveLength(MAX_ALTERNATIVES);
    expect(alternatives.every((alternative) => alternative.probability === 0)).toBe(true);
    expect(alternatives.some((alternative) => alternative.id === 'm0')).toBe(false);
  });
});

describe('building the decision summary', () => {
  it('includes only the optional fields that were reported', () => {
    expect(
      buildDecisionSummary(
        {
          provider: 'jev',
          model: 'jev-test-1',
          selectedId: 'm0',
          probabilities: { m0: 0.8 },
          confidence: 0.8,
          latencyMs: 12.6,
          inputTokens: 120,
        },
        [{ id: 'm1', san: 'm1', probability: 0.2 }],
      ),
    ).toEqual({
      provider: 'jev',
      model: 'jev-test-1',
      selectedId: 'm0',
      confidence: 0.8,
      alternatives: [{ id: 'm1', san: 'm1', probability: 0.2 }],
      latencyMs: 13,
      inputTokens: 120,
      hasProbabilities: true,
    });

    const minimal = buildDecisionSummary(
      { provider: 'mock', model: 'mock-deterministic', selectedId: 'm0', latencyMs: -4 },
      [],
    );
    expect(minimal).toEqual({
      provider: 'mock',
      model: 'mock-deterministic',
      selectedId: 'm0',
      alternatives: [],
      latencyMs: 0,
      hasProbabilities: false,
    });
    expect(minimal).not.toHaveProperty('confidence');
    expect(minimal).not.toHaveProperty('inputTokens');
  });
});
