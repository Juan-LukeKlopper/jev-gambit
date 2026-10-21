/**
 * Abuse controls for billable provider inference.
 *
 * The policy here is deliberately pure: it decides, given a counter and a
 * limit, whether a request may proceed. Enforcement — making the counter
 * atomic across concurrent requests — happens in the Durable Object that owns
 * the session's state. Splitting the policy from the mechanism keeps the
 * policy testable without a runtime and keeps the runtime free of policy.
 */

/** The default number of billable provider requests a session may make per hour. */
export const DEFAULT_SESSION_PAID_REQUEST_BUDGET = 60;

/** The window over which the per-session budget is counted. */
export const BUDGET_WINDOW_MS = 60 * 60 * 1000;

export interface BudgetState {
  /** Number of billable requests made in the current window. */
  readonly used: number;
  /** Epoch milliseconds at which the current window began. */
  readonly windowStartedAt: number;
}

export interface BudgetDecision {
  /** Whether the request may proceed to the provider. */
  readonly allowed: boolean;
  /** The budget remaining in the current window. */
  readonly remaining: number;
  /** Epoch milliseconds at which the current window ends. */
  readonly resetsAt: number;
}

/**
 * Decide whether another billable request may be made.
 *
 * The window rolls forward when it has elapsed, so a session that has been
 * idle for an hour starts with a full budget again.
 */
export function evaluateBudget(
  state: BudgetState,
  limit: number,
  now: number = Date.now(),
): BudgetDecision {
  const windowExpired = now - state.windowStartedAt >= BUDGET_WINDOW_MS;
  const used = windowExpired ? 0 : state.used;
  const windowStartedAt = windowExpired ? now : state.windowStartedAt;
  const resetsAt = windowStartedAt + BUDGET_WINDOW_MS;

  if (used >= limit) {
    return { allowed: false, remaining: 0, resetsAt };
  }
  return { allowed: true, remaining: limit - used - 1, resetsAt };
}

/** The state a session starts with. */
export function initialBudgetState(now: number = Date.now()): BudgetState {
  return { used: 0, windowStartedAt: now };
}
