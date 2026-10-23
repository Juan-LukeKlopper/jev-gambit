/**
 * The public surface of the game service.
 */

export { GameSession } from './session.js';
export { handleGameSessionRequest, type GameSessionContext } from './handler.js';
export { DurableObjectGameStore, MemoryGameStore, STATE_KEY } from './store.js';
export type { GameStore, GameStoreUpdate } from './store.js';
export {
  decideIdempotency,
  branchFingerprint,
  idempotencyKeyFor,
  moveFingerprint,
  type IdempotencyOutcome,
} from './idempotency.js';
export {
  buildAlternatives,
  buildCandidateMap,
  buildDecisionSummary,
  resolveSelectedCandidate,
  MAX_ALTERNATIVES,
} from './decision.js';
export { GameError } from './errors.js';
export { newBranchId, newDecisionId, newGameId } from './ids.js';
export { reserveBudget } from './budget.js';
export type {
  BranchState,
  DecisionRecord,
  GameState,
  IdempotencyRecord,
  PendingTurn,
  ResignationRecord,
} from './state.js';
