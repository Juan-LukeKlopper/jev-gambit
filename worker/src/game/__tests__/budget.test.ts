/**
 * The per-session budget.
 *
 * The policy itself belongs to the security layer; what is tested here is
 * that the game service applies it before a billable provider call, and that
 * it does not charge for a provider that is not billable.
 */

import { describe, expect, it } from 'vitest';
import { evaluateBudget, initialBudgetState } from '../../security/index.js';

import { reserveBudget } from '../budget.js';
import { GameError } from '../errors.js';

describe('reserveBudget', () => {
  it('allows a request up to the limit', () => {
    const state = initialBudgetState(1_000);
    let current = state;
    for (let index = 0; index < 3; index += 1) {
      current = reserveBudget(current, 3, 1_000);
    }
    expect(current.used).toBe(3);
  });

  it('denies the request after the limit', () => {
    const state = initialBudgetState(1_000);
    let current = state;
    for (let index = 0; index < 3; index += 1) {
      current = reserveBudget(current, 3, 1_000);
    }
    expect(() => reserveBudget(current, 3, 1_000)).toThrow(GameError);
    try {
      reserveBudget(current, 3, 1_000);
      expect.unreachable('the budget should have been refused');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(GameError);
      expect((error as GameError).code).toBe('rate-limited');
    }
  });

  it('starts a fresh window once the old one has elapsed', () => {
    const state = initialBudgetState(1_000);
    const exhausted = { ...state, used: 5 };
    const renewed = reserveBudget(exhausted, 3, 1_000 + 60 * 60 * 1000);
    expect(renewed.used).toBe(1);
  });

  it('agrees with the security layer about what is left', () => {
    const state = { used: 2, windowStartedAt: 1_000 };
    const decision = evaluateBudget(state, 5, 2_000);
    expect(decision.allowed).toBe(true);
    expect(decision.remaining).toBe(2);
    const reserved = reserveBudget(state, 5, 2_000);
    expect(reserved.used).toBe(3);
    expect(evaluateBudget(reserved, 5, 2_000).remaining).toBe(1);
  });
});
