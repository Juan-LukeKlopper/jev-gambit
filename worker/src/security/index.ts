/**
 * The security layer: the trust boundary between the network and the
 * application.
 *
 * Nothing in this directory knows about chess, providers or rendering. It
 * knows how to tell a genuine request from a forged one, how to keep a
 * request from being too large, how to keep a session from spending money it
 * has not been granted, and how to say "no" without leaking why.
 */

export {
  SessionTokenError,
  SigningKeyring,
  SESSION_TOKEN_TTL_MS,
  newSessionClaims,
  newSessionId,
  type SessionClaims,
  type SessionTokenFailure,
} from './session-token.js';

export {
  BUDGET_WINDOW_MS,
  DEFAULT_SESSION_PAID_REQUEST_BUDGET,
  evaluateBudget,
  initialBudgetState,
  type BudgetDecision,
  type BudgetState,
} from './budget.js';

export {
  RequestRejected,
  assertAllowedOrigin,
  parseBody,
  readJsonBody,
  type RequestRejection,
} from './request.js';

export { errorBody, errorResponse, statusForCode } from './errors.js';

export { CONTENT_SECURITY_POLICY, SECURITY_HEADERS, withSecurityHeaders } from './headers.js';

export * from './create-game-limiter.js';
