/**
 * A realistic `GameState`, built from the corpus.
 *
 * The store's cost depends on the size of the state it holds, so the state
 * the store scenario uses is built to be *representative* rather than
 * convenient: a branch at the ply cap, the decision records that branch
 * would have produced, and the idempotency records the retention policy
 * would have kept.
 *
 * The shape is the one in `worker/src/game/state.ts`; nothing here is
 * invented.
 */

import type { LegalMove } from '../../../packages/chess-core/src/index.js';
import { initialBudgetState } from '../../../worker/src/security/budget.js';
import type { GameState } from '../../../worker/src/game/state.js';

import type { CorpusLine } from './corpus.mts';

/** How many decision records a line of this length would have produced. */
export const DECISION_RECORDS = 12;

/** How many idempotency records the retention policy would have kept. */
export const IDEMPOTENCY_RECORDS = 20;

/** Builds a state that looks like a game that has been played to the cap. */
export function realisticGameState(line: CorpusLine, now = 1_700_000_000_000): GameState {
  const decisions: Record<string, GameState['decisions'][string]> = {};
  for (let index = 0; index < DECISION_RECORDS; index += 1) {
    const id = `dec-${index.toString().padStart(8, '0')}`;
    const at = Math.min(index * 2, line.moves.length);
    decisions[id] = {
      id,
      branchId: 'main',
      movesBefore: line.moves.slice(0, at),
      fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      candidates: [],
      selectedId: 'e2e4',
      alternatives: [],
      probabilityById: {},
      provider: 'mock',
      model: 'mock-deterministic',
      confidence: 0.5,
      hasProbabilities: false,
      latencyMs: 1,
      inputTokens: undefined,
      ply: at,
      recordedAt: now - index * 1000,
      compacted: false,
    };
  }

  const idempotency: Record<string, GameState['idempotency'][string]> = {};
  for (let index = 0; index < IDEMPOTENCY_RECORDS; index += 1) {
    const key = `idem-${index.toString().padStart(8, '0')}`;
    idempotency[key] = {
      status: 'completed',
      fingerprint: `fp-${index.toString().padStart(8, '0')}`,
      branchId: 'main',
      sessionId: 'bench-session',
      startedAt: now - index * 1000,
      response: null,
      statusCode: 200,
      turnState: 'committed',
    };
  }

  return {
    gameId: 'bench-game-00000000',
    provider: 'mock',
    humanColor: 'white',
    startFen: line.startFen,
    sessionId: 'bench-session',
    createdAt: now - 3_600_000,
    updatedAt: now,
    branches: {
      main: {
        branchId: 'main',
        parentBranchId: null,
        parentDecisionId: null,
        moves: line.moves,
        lastDecisionId: `dec-${(DECISION_RECORDS - 1).toString().padStart(8, '0')}`,
        pendingTurn: null,
        resignation: null,
      },
    },
    decisions,
    idempotency,
    budget: initialBudgetState(now - 3_600_000),
  };
}

/** A legal move, used where the state shape needs one. */
export const SAMPLE_LEGAL_MOVE: LegalMove = {
  id: 'e2e4',
  san: 'e4',
  from: 'e2',
  to: 'e4',
  piece: 'p',
};
