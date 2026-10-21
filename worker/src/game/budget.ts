/**
 * The per-session budget, as the game service uses it.
 *
 * The *policy* — how many billable requests a session may make in an hour —
 * belongs to the security layer and is not restated here. This module only
 * adapts that policy to the shape the store keeps, and it does so by reading
 * the decision the policy function returns rather than by repeating the
 * window arithmetic, so the two can never drift apart.
 */

import { BUDGET_WINDOW_MS, evaluateBudget, type BudgetState } from '../security/index.js';

import { GameError } from './errors.js';

/**
 * Reserves one unit of budget.
 *
 * The policy function reports what is *left* once the request has been
 * allowed, so the new count is the limit minus what is left.
 *
 * @throws GameError `rate-limited` when the session has nothing left.
 */
export function reserveBudget(state: BudgetState, limit: number, now: number): BudgetState {
  const decision = evaluateBudget(state, limit, now);
  if (!decision.allowed) {
    throw new GameError(
      'rate-limited',
      'This session has used its request budget. Try again later.',
      `budget of ${limit} per window exhausted`,
    );
  }
  return {
    used: limit - decision.remaining,
    windowStartedAt: decision.resetsAt - BUDGET_WINDOW_MS,
  };
}
