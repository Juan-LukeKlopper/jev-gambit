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

import type {
  Alternative,
  Color,
  JevStyle,
  LegalMove,
  ProviderId,
  SubmittedMove,
} from '@jevs-gambit/contracts';
import type { ReplayMove } from '@jevs-gambit/chess-core';

import type { BudgetState } from '../security/index.js';

/**
 * How far a turn's provider call got, for the inference guard's release
 * (ADR-013). `pre-dispatch-failure` releases before the provider could have
 * been contacted; `post-dispatch` means the release happens after a dispatch
 * that may have been billed; `ambiguous` means the caller cannot tell.
 */
export type GuardReservationOutcome = 'pre-dispatch-failure' | 'post-dispatch' | 'ambiguous';

/**
 * The reservation a turn took with the deployment-wide inference guard.
 *
 * The reservation identifier and the release classification ride with the
 * in-flight record so the turn lifecycle wave can release the guard
 * *idempotently, by reservation id*. Until the guard's reservation ledger
 * (Agent C) issues identifiers, both fields start as `null` and are filled in
 * by whoever owns the release: the classification happens at the call
 * boundary, the identifier at the guard.
 */
export interface GuardReservationTrace {
  /** The guard-issued reservation identifier; `null` until the guard issues ids. */
  readonly reservationId: string | null;
  /** The release classification; `null` until it has been decided. */
  readonly outcome: GuardReservationOutcome | null;
}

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

/**
 * A resignation, recorded on the branch it ended.
 *
 * The rules engine does not know about resignations: it knows the rules of
 * chess, and a player giving up is not one of them. The authoritative record
 * of the ending therefore lives in the game's own state, next to the line it
 * ended, and the status a client reads is the rules engine's verdict with
 * this record applied.
 */
export interface ResignationRecord {
  /** The colour that resigned. */
  readonly resignedBy: Color;
  /** The colour that won as a result. */
  readonly winner: Color;
  /** Epoch ms at which the resignation was recorded. */
  readonly recordedAt: number;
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
  /**
   * The resignation that ended this branch, if any.
   *
   * `null` on a branch that is still playable. A branch that has been
   * resigned is over: no further move is accepted on it, and the status it
   * reports names the resignation rather than the rules engine's own verdict.
   */
  readonly resignation: ResignationRecord | null;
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
  /** Epoch ms at which the record was written; retention orders records by it. */
  readonly recordedAt: number;
  /**
   * True when retention compacted this record to a distribution-less marker:
   * identity (id, branch, ply, selected move, provider, model) is kept so the
   * branch tree stays resolvable, but the line, the candidate set, the
   * alternatives and the distribution were dropped. A compacted record can
   * never be branched from — there are no stored alternatives left to offer.
   */
  readonly compacted: boolean;
}

/** The lifecycle state of a turn, for durable recovery (CON-P2-003). */
export type TurnState =
  'reserved' | 'dispatched' | 'result-received' | 'committed' | 'failed-pre-dispatch' | 'ambiguous';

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
  /**
   * The guard reservation this turn took, in the trace the turn lifecycle
   * wave expects (ADR-013). Present on in-flight records only.
   */
  readonly reservation?: GuardReservationTrace | undefined;
  /** Durable turn lifecycle state (CON-P2-003). */
  readonly turnState?: TurnState | undefined;
  /** Stable identifier for this turn, for recovery correlation. */
  readonly turnId?: string | undefined;
  /** Epoch ms at which the in-flight lease expires. */
  readonly leaseUntilAt?: number | undefined;
  /** Whether the provider dispatch was attempted. */
  readonly dispatchAttempted?: boolean | undefined;
  /** How many dispatch attempts have been made (1 initial + recoveries). */
  readonly attempts?: number | undefined;
  /**
   * The move this turn was made for.
   *
   * A turn that ends ambiguously never committed, so the branch's own line
   * does not carry the move. The recovery needs it to put the move back
   * before the model is asked anything, and it is the only durable record
   * of what the client asked for.
   */
  readonly humanMove?: SubmittedMove | undefined;
}

/** The whole authoritative state of one game. */
export interface GameState {
  readonly gameId: string;
  readonly provider: ProviderId;
  readonly humanColor: Color;
  /** The play style chosen when the game was created. */
  readonly style: JevStyle;
  /** The position the game started from. */
  readonly startFen: string;
  /** The browser session this game belongs to. */
  readonly sessionId: string;
  readonly createdAt: number;
  /** Epoch ms of the last durable state change, used by the expired-game sweep. */
  readonly updatedAt: number;
  readonly branches: Readonly<Record<string, BranchState>>;
  readonly decisions: Readonly<Record<string, DecisionRecord>>;
  readonly idempotency: Readonly<Record<string, IdempotencyRecord>>;
  readonly budget: BudgetState;
}
