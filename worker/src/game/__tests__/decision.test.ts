/**
 * Candidate membership validation.
 *
 * The provider returns a move *identifier*. The server must check that the
 * identifier is one it offered, and must apply the move it looked up. A
 * provider that names something else is a failure — never an invitation to
 * play a different move.
 */

import { describe, expect, it } from 'vitest';
import { createGame, type LegalMove } from '@jevs-gambit/chess-core';

import { buildAlternatives, buildCandidateMap, resolveSelectedCandidate } from '../decision.js';
import { GameError } from '../errors.js';

function candidates(): LegalMove[] {
  return createGame().legalMoves();
}

describe('resolveSelectedCandidate', () => {
  it('returns the candidate that was named', () => {
    const set = candidates();
    const first = set[0];
    expect(first).toBeDefined();
    if (first === undefined) {
      return;
    }
    expect(resolveSelectedCandidate(set, first.id)).toEqual(first);
  });

  it('refuses an identifier that was never offered', () => {
    const set = candidates();
    expect(() => resolveSelectedCandidate(set, 'a1a8')).toThrow(GameError);
    try {
      resolveSelectedCandidate(set, 'a1a8');
      expect.unreachable('the selection should have been refused');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(GameError);
      expect((error as GameError).code).toBe('invalid-provider-selection');
    }
  });

  it('refuses a legal-looking identifier from another position', () => {
    const set = candidates();
    // After 1.e4 e5 it is Black to move, so every legal move here is a Black
    // move. None of them is legal in the opening position, where it is White
    // to move — but each one is a well-formed move identifier, which is
    // exactly the shape an out-of-position answer takes.
    const afterOpenings = createGame(
      'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 2',
    );
    const other = afterOpenings.legalMoves();
    const foreign = other[0];
    expect(foreign).toBeDefined();
    if (foreign === undefined) {
      return;
    }
    expect(() => resolveSelectedCandidate(set, foreign.id)).toThrow(GameError);
  });
});

describe('buildCandidateMap', () => {
  it('maps every candidate by its identifier', () => {
    const set = candidates();
    const map = buildCandidateMap(set);
    expect(map.size).toBe(set.length);
    for (const candidate of set) {
      expect(map.get(candidate.id)).toEqual(candidate);
    }
  });
});

describe('buildAlternatives', () => {
  it('excludes the move that was played', () => {
    const set = candidates();
    const selected = set[0];
    expect(selected).toBeDefined();
    if (selected === undefined) {
      return;
    }
    const alternatives = buildAlternatives(set, selected.id, {});
    expect(alternatives).toHaveLength(set.length - 1);
    expect(alternatives.some((alternative) => alternative.id === selected.id)).toBe(false);
  });

  it('orders the alternatives by the model preference', () => {
    const set = candidates();
    const selected = set[0];
    expect(selected).toBeDefined();
    if (selected === undefined) {
      return;
    }
    const probabilities: Record<string, number> = {};
    set.forEach((candidate, index) => {
      probabilities[candidate.id] = index / set.length;
    });
    const alternatives = buildAlternatives(set, selected.id, probabilities);
    for (let index = 1; index < alternatives.length; index += 1) {
      const previous = alternatives[index - 1];
      const current = alternatives[index];
      expect(previous).toBeDefined();
      expect(current).toBeDefined();
      if (previous === undefined || current === undefined) {
        return;
      }
      expect(previous.probability).toBeGreaterThanOrEqual(current.probability);
    }
  });

  it('reports no preference when the provider returned no distribution', () => {
    const set = candidates();
    const selected = set[0];
    expect(selected).toBeDefined();
    if (selected === undefined) {
      return;
    }
    const alternatives = buildAlternatives(set, selected.id, {});
    for (const alternative of alternatives) {
      expect(alternative.probability).toBe(0);
    }
  });

  it('never reports a probability outside the contract range', () => {
    const set = candidates();
    const selected = set[0];
    expect(selected).toBeDefined();
    if (selected === undefined) {
      return;
    }
    const alternatives = buildAlternatives(set, selected.id, { [selected.id]: 4 });
    for (const alternative of alternatives) {
      expect(alternative.probability).toBeGreaterThanOrEqual(0);
      expect(alternative.probability).toBeLessThanOrEqual(1);
    }
  });
});
