/**
 * The authoritative state of one game.
 *
 * The Durable Object owns this state and is the only thing that mutates it.
 * The Worker routes and authenticates; the Durable Object decides.
 *
 * Two shapes matter here:
 *
 *  - A **branch** is a line of play. It stores the moves, not the position,
 *    so that repetition-sensitive state (threefold, the fifty-move rule) is
 *    recomputed from the line itself and is therefore correct for every
 *    branch independently.
 *  - A **decision** records what the model was asked and what it answered.
 *    It stores the line *before* the model's move, which is what makes
 *    "what else would you have played?" possible without another provider
 *    call: the alternatives are already on disk.
 */

import type { Alternative, Color, LegalMove, ProviderId } from '@jevs-gambit/contracts';
import type { ReplayMove } from '@jevs-gambit/chess-core';

import type { BudgetState } from '../security/index.js';

/**
 * A turn that has been reserved but not yet finished.
 *
 * Its presence is what stops two concurrent requests from both starting a
 * provider call on the same branch.
 */
export interface PendingTurn {
  /** The idempotency record key that owns this turn. */
  readonly idempotencyKey: string;
  /** The fingerprint of the request that reserved the turn. */
  readonly fingerprint: string;
  /** When the turn was reserved, in epoch milliseconds. */
  readonly startedAt: number;
}

/** One line of play within a game. */
export interface BranchState {
  readonly branchId: string;
  /** The branch this one was forked from, if any. */
  readonly parentBranchId: string | null;
  /** The decision this branch was forked from, if any. */
  readonly parentDecisionId: string | null;
  /** Every move played on this line, oldest first. */
  readonly moves: readonly ReplayMove[];
  /** The most recent model decision taken on this branch, if any. */
  readonly lastDecisionId: string | null;
  /** The turn currently being applied, if any. */
  readonly pendingTurn: PendingTurn | null;
}

/** What the model was asked, and what it answered. */
export interface DecisionRecord {
  readonly id: string;
  readonly branchId: string;
  /** The line as it stood immediately before the model's move. */
  readonly movesBefore: readonly ReplayMove[];
  /** The position immediately before the model's move. */
  readonly fen: string;
  /** Every candidate the model was offered. */
  readonly candidates: readonly LegalMove[];
  /** The candidate the model chose. */
  readonly selectedId: string;
  /** The candidates it did not choose, most preferred first. */
  readonly alternatives: readonly Alternative[];
  /** The provider's distribution, restricted to the candidates. */
  readonly probabilityById: Readonly<Record<string, number>>;
  readonly provider: ProviderId;
  /** The exact model version that answered. */
  readonly model: string;
  readonly confidence: number | undefined;
  /** False when the provider returned no distribution at all. */
  readonly hasProbabilities: boolean;
  readonly latencyMs: number;
  readonly inputTokens: number | undefined;
  /** The ply at which the model's move was played. */
  readonly ply: number;
}

/** The record of one idempotency key. */
export interface IdempotencyRecord {
  readonly status: 'in-flight' | 'completed';
  /** Identifies the *request*, not just the key, so a reused key with a
   * different move is detected rather than silently replayed. */
  readonly fingerprint: string;
  readonly branchId: string;
  /** The session that made the request. A replay must present the same
   * session, so a key cannot be used to harvest a live token. */
  readonly sessionId: string;
  readonly startedAt: number;
  /** The serialised response body, for a completed record. */
  readonly response: string | null;
  readonly statusCode: number;
}

/** The whole authoritative state of one game. */
export interface GameState {
  readonly gameId: string;
  readonly provider: ProviderId;
  readonly humanColor: Color;
  /** The position the game started from. */
  readonly startFen: string;
  /** The browser session this game belongs to. */
  readonly sessionId: string;
  readonly createdAt: number;
  readonly branches: Readonly<Record<string, BranchState>>;
  readonly decisions: Readonly<Record<string, DecisionRecord>>;
  readonly idempotency: Readonly<Record<string, IdempotencyRecord>>;
  readonly budget: BudgetState;
}
