/**
 * The game's lifecycle bounds, as a policy the write boundary applies (ADR-015,
 * CHESS-P2-007).
 *
 * Every rule here is a *pure* function over the state shapes, so it can be
 * unit-tested without a runtime, and the handler applies it before the write
 * it guards:
 *
 * - the line length cap (`MAX_GAME_PLIES`, from the contract): a move whose
 *   application would take a branch past the cap is refused with
 *   `game-length-limit` - never a fabricated chess termination, and never a
 *   response that the contract's schemas cannot represent;
 * - the branch cap (`MAX_GAME_BRANCHES`): branch creation is refused with
 *   `branch-limit` once the game holds that many branches, main included;
 * - retention: per-game idempotency records and decision records are bounded
 *   by age and count, so a long-lived game cannot grow its Durable Object
 *   state without limit;
 * - the expired-game sweep: idle games are removed by a Durable Object alarm
 *   after a configurable TTL, and scheduling happens only when the sweep is
 *   enabled.
 *
 * Retention evicts only what the game can afford to forget. In-flight
 * idempotency records are never evicted (a duplicate must never re-trigger a
 * running turn), decisions of the active line are never compacted, and a
 * compacted decision keeps an identity marker so the branch tree stays
 * resolvable - the marker just cannot honour a new fork, because its
 * alternatives are gone.
 */

import {
  COMPLETED_IDEMPOTENCY_TTL_MS,
  MAX_COMPLETED_IDEMPOTENCY_RECORDS,
  MAX_DECISION_RECORDS,
  MAX_GAME_BRANCHES,
  MAX_GAME_PLIES,
} from '@jevs-gambit/contracts';
import type { WorkerEnv } from '../env.js';

import { branchLimitError, gameLengthLimitError, type GameError } from './errors.js';
import type { DecisionRecord, GameState, IdempotencyRecord } from './state.js';

/**
 * The caps themselves live in the contract, so that the client, the worker
 * and the tests all read one set of numbers. They are re-exported here
 * because this module is the game layer's view of the policy.
 */
export {
  COMPLETED_IDEMPOTENCY_TTL_MS,
  MAX_COMPLETED_IDEMPOTENCY_RECORDS,
  MAX_DECISION_RECORDS,
  MAX_GAME_BRANCHES,
};

/** The default idle time after which a game's state is swept, in hours. */
export const DEFAULT_GAME_TTL_HOURS = 168;

// ── Line length ────────────────────────────────────────────────────────────

/**
 * The ply count the branch would reach after a full turn.
 *
 * A normal turn adds the human's move and the model's move - two plies. A
 * turn that *ends* the game adds the human's move and nothing else, because
 * the model is never consulted in a finished position. `moveCount` is the
 * length of the branch before the turn; `turnFinished` says whether the
 * human's move itself ended the game.
 */
export function plyAfterTurn(moveCount: number, turnFinished: boolean): number {
  return moveCount + (turnFinished ? 1 : 2);
}

/**
 * Whether a turn on a branch of this length would exceed the contract's ply
 * cap. Refusing *before* the write is the point: a branch past the cap could
 * not be represented by the contract's response schemas.
 */
export function exceedsPlyCap(moveCount: number, turnFinished: boolean): boolean {
  return plyAfterTurn(moveCount, turnFinished) > MAX_GAME_PLIES;
}

/** The number of branches a game holds, main included. */
export function branchCount(state: Pick<GameState, 'branches'>): number {
  return Object.keys(state.branches).length;
}

/**
 * Whether creating a branch would exceed the branch cap.
 *
 * The count is checked against the state as it stands, so the branch being
 * created is the one the game cannot afford.
 */
export function wouldExceedBranchCap(state: Pick<GameState, 'branches'>): boolean {
  return branchCount(state) >= MAX_GAME_BRANCHES;
}

/** The refusal for a move that would take a branch past the ply cap. */
export function plyCapError(moveCount: number, turnFinished: boolean): GameError {
  return gameLengthLimitError(
    `the branch holds ${moveCount} plies and this turn would take it to ${plyAfterTurn(moveCount, turnFinished)}`,
  );
}

/** The refusal for creating one branch too many. */
export function branchCapError(count: number): GameError {
  return branchLimitError(`the game already holds ${count} branches of ${MAX_GAME_BRANCHES}`);
}

// ── Idempotency retention ──────────────────────────────────────────────────

export interface IdempotencyRetentionOptions {
  /** The pruning time; a record's age is `now - startedAt`. */
  readonly now: number;
  /** The maximum number of completed records to keep. */
  readonly maxCompleted?: number | undefined;
  /** How long a completed record may live. */
  readonly completedTtlMs?: number | undefined;
}

/**
 * Bounds the idempotency records of one game.
 *
 * The policy, in force:
 *
 *  1. **TTL.** A *completed* record older than `completedTtlMs` is dropped.
 *     In-flight records are never dropped: their request is still running,
 *     and dropping one would let a duplicate start a second provider call.
 *  2. **Count.** If completed records exceed `maxCompleted`, the oldest are
 *     dropped newest-first (ordered by `startedAt`; ties by key, so the
 *     result is deterministic).
 *  3. A record started in the future is treated as new - clocks drift, and a
 *     future stamp must not pin the record as "always oldest".
 *
 * The returned map contains exactly the records that survive the policy.
 */
export function pruneIdempotency(
  records: Readonly<Record<string, IdempotencyRecord>>,
  options: IdempotencyRetentionOptions,
): Readonly<Record<string, IdempotencyRecord>> {
  const maxCompleted = options.maxCompleted ?? MAX_COMPLETED_IDEMPOTENCY_RECORDS;
  const completedTtlMs = options.completedTtlMs ?? COMPLETED_IDEMPOTENCY_TTL_MS;

  const entries = Object.entries(records).filter(([, record]) => record !== undefined);

  const completed = entries
    .filter(([, record]) => record.status === 'completed')
    .sort(
      ([leftKey, left], [rightKey, right]) =>
        left.startedAt - right.startedAt || (leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0),
    );

  const keep = new Set<string>();
  for (const [key, record] of entries) {
    if (record.status === 'in-flight') {
      keep.add(key);
      continue;
    }
    if (record.startedAt > options.now) {
      keep.add(key); // A future stamp is a clock anomaly, not an old record.
      continue;
    }
    if (options.now - record.startedAt <= completedTtlMs) {
      keep.add(key);
    }
  }
  // Newest-first count bound: drop oldest completions until the cap holds.
  let excess = completed.filter(([key]) => keep.has(key)).length - maxCompleted;
  for (const [key] of completed) {
    if (excess <= 0) {
      break;
    }
    if (!keep.has(key)) {
      continue;
    }
    keep.delete(key);
    excess -= 1;
  }

  const kept: Record<string, IdempotencyRecord> = {};
  for (const [key, record] of entries) {
    if (keep.has(key)) {
      kept[key] = record;
    }
  }
  return kept;
}

// ── Decision retention ─────────────────────────────────────────────────────

export interface DecisionRetentionOptions {
  /** Branches whose decisions must never be compacted: the active line. */
  readonly protectedBranchIds: ReadonlySet<string>;
  /** The maximum number of records to keep. */
  readonly maxRecords?: number | undefined;
}

/**
 * Compacts a decision record to a distribution-less marker.
 *
 * What a marker keeps: the identity the branch tree needs (its id, the branch
 * and ply it belongs to, the selected move, the provider and model that made
 * it and its original `recordedAt`). What it drops: the line
 * (`movesBefore` - up to the branch's full length), the candidate set, the
 * alternatives and the probability distribution - the parts that would let a
 * new fork be built from it, and the parts that cost the most storage.
 * `hasProbabilities` goes `false` because there is no distribution left, and
 * `compacted` marks the record so branching from it is refused honestly
 * ("the decision's alternatives are no longer retained") instead of building
 * a branch at the wrong ply.
 */
export function compactDecision(record: DecisionRecord): DecisionRecord {
  return {
    id: record.id,
    branchId: record.branchId,
    movesBefore: [],
    fen: record.fen,
    candidates: [],
    selectedId: record.selectedId,
    alternatives: [],
    probabilityById: {},
    provider: record.provider,
    model: record.model,
    confidence: undefined,
    hasProbabilities: false,
    latencyMs: 0,
    inputTokens: undefined,
    ply: record.ply,
    recordedAt: record.recordedAt,
    compacted: true,
  };
}

/**
 * Bounds the decision records of one game.
 *
 * The policy, in force:
 *
 *  1. **Never touch the active line.** A record whose branch is in
 *     `protectedBranchIds` - `'main'`, plus the branch the game is being
 *     written to - is never compacted. A game that plays one line only can
 *     therefore exceed the cap by at most the line's own length: at two
 *     plies per decision, `MAX_GAME_PLIES` bounds a single line to about 200
 *     decisions, so the bound is real even when it is not met to the digit.
 *  2. **Oldest first.** Among unprotected, un-compacted records, eviction
 *     goes oldest first (by `recordedAt`; ties by id) until the game holds
 *     `maxRecords` records again.
 *  3. **Markers are final.** A compacted record already carries nothing
 *     heavy, so it is never compacted again; it still counts toward the cap.
 *     It is the record's last form: no branch reference is ever allowed to
 *     dangle, so eviction stops at the marker.
 *  4. **Stable order.** Ties break by id, so two prunings of the same state
 *     compact the same records.
 */
export function pruneDecisions(
  decisions: Readonly<Record<string, DecisionRecord>>,
  options: DecisionRetentionOptions,
): Readonly<Record<string, DecisionRecord>> {
  const maxRecords = options.maxRecords ?? MAX_DECISION_RECORDS;
  const ids = Object.keys(decisions);
  if (ids.length <= maxRecords) {
    return decisions;
  }

  const evictable = ids
    .filter((id) => {
      const record = decisions[id];
      if (record === undefined) {
        return false;
      }
      return !options.protectedBranchIds.has(record.branchId) && !record.compacted;
    })
    .sort(
      (leftId, rightId) =>
        (decisions[leftId]?.recordedAt ?? 0) - (decisions[rightId]?.recordedAt ?? 0) ||
        (leftId < rightId ? -1 : leftId > rightId ? 1 : 0),
    );

  let excess = ids.length - maxRecords;
  const next: Record<string, DecisionRecord> = { ...decisions };
  for (const id of evictable) {
    if (excess <= 0) {
      break;
    }
    const record = decisions[id];
    if (record === undefined) {
      continue;
    }
    next[id] = compactDecision(record);
    excess -= 1;
  }
  return next;
}

// ── The expired-game sweep ─────────────────────────────────────────────────

/** The sweep policy as the session applies it. */
export interface GameCleanupPolicy {
  /** How long a game may stay idle before it is swept, in ms. */
  readonly ttlMs: number;
  /** False when `GAME_TTL_HOURS` is set to `0`. */
  readonly enabled: boolean;
  /** True when the operator explicitly turned the sweep off. */
  readonly explicitlyDisabled: boolean;
}

/** The upper bound on a TTL, in hours (a year). */
const MAX_GAME_TTL_HOURS = 24 * 365;

/**
 * Reads the expired-game cleanup policy from the environment.
 *
 * `GAME_TTL_HOURS` - fractional hours are accepted (a test or an operator can
 * ask for a 36-second TTL with `0.01`); the default is
 * {@link DEFAULT_GAME_TTL_HOURS}; `0` disables the sweep and is logged (see
 * below); anything unparsable, negative or unreasonably large falls back to
 * the default rather than inventing a policy of its own.
 *
 * A disabled sweep is logged once per policy read - i.e. once per Durable
 * Object activation - because a deployment whose games are swept never is
 * one whose storage footprint should surprise its operator.
 */
export function readGameCleanupPolicy(env: WorkerEnv): GameCleanupPolicy {
  // `GAME_TTL_HOURS` is not on `WorkerEnv` yet: the orchestrator lands the
  // shared env field (`worker/src/env.ts` is owned by the integration wave),
  // so the variable is read defensively. No `any` - the value is unknown and
  // narrowed to the string the variable must be.
  const hours = (env as WorkerEnv & { GAME_TTL_HOURS?: string }).GAME_TTL_HOURS;
  const defaultTtlMs = DEFAULT_GAME_TTL_HOURS * 60 * 60 * 1000;

  if (hours === undefined || hours.trim() === '') {
    return { ttlMs: defaultTtlMs, enabled: true, explicitlyDisabled: false };
  }

  const parsed = Number(hours);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > MAX_GAME_TTL_HOURS) {
    return { ttlMs: defaultTtlMs, enabled: true, explicitlyDisabled: false };
  }

  const ttlMs = parsed * 60 * 60 * 1000;
  if (ttlMs === 0) {
    console.warn(
      'GAME_TTL_HOURS=0 disables the expired-game sweep; game state is retained for ever.',
    );
    return { ttlMs: 0, enabled: false, explicitlyDisabled: true };
  }
  return { ttlMs, enabled: true, explicitlyDisabled: false };
}

/** The last activity of a game, as the sweep sees it. */
export function lastActivityAt(state: {
  readonly createdAt: number;
  readonly updatedAt: number;
}): number {
  return Math.max(state.createdAt, state.updatedAt);
}

/**
 * Whether a game is idle beyond the TTL.
 *
 * A disabled policy never expires a game - the same default the handler uses
 * when it declines to schedule an alarm at all.
 */
export function isGameExpired(
  state: { readonly createdAt: number; readonly updatedAt: number },
  now: number,
  ttlMs: number,
): boolean {
  if (!(Number.isFinite(ttlMs) && ttlMs > 0)) {
    return false;
  }
  return lastActivityAt(state) + ttlMs <= now;
}

/**
 * When the sweep alarm should fire for a game, in epoch ms.
 *
 * Returns `null` when nothing should be scheduled - a disabled policy. Note
 * the alarm is *scheduled* at the idle horizon even though the game it
 * guards is recreated on every write: each write re-arms the alarm to the
 * state's own horizon, so a game that is written to never sees the sweep and
 * a game nobody writes to is swept at its horizon.
 */
export function nextAlarmAt(
  state: { readonly createdAt: number; readonly updatedAt: number },
  ttlMs: number,
): number | null {
  if (!(Number.isFinite(ttlMs) && ttlMs > 0)) {
    return null;
  }
  return lastActivityAt(state) + ttlMs;
}

// ── The sweep plan ──────────────────────────────────────────────────────────

/** One in-flight turn whose lease has expired. */
export interface ExpiredLease {
  /** The idempotency record key the turn owns. */
  readonly recordKey: string;
  /** The branch the turn was reserved on. */
  readonly branchId: string;
  /** The fingerprint of the request that reserved the turn. */
  readonly fingerprint: string;
  /** The guard reservation the turn held, when it took one. */
  readonly reservationId: string | null;
  /** Whether a provider dispatch was attempted before the lease expired. */
  readonly dispatchAttempted: boolean;
}

/** What the sweep does with one game. */
export interface GameSweepPlan {
  /**
   * True when the game itself has been idle beyond the TTL: its state is
   * removed, and nothing of it is kept.
   */
  readonly gameExpired: boolean;
  /** The in-flight turns whose lease has expired, oldest first. */
  readonly expiredLeases: readonly ExpiredLease[];
}

/**
 * Decides what the expired-game sweep does with one game.
 *
 * The sweep has two jobs, and they answer to different rules:
 *
 *  1. **The game itself.** A game nobody has touched for longer than the
 *     TTL is removed whole - its branches, its decisions and its
 *     idempotency records go with it. A game that is still within the TTL
 *     is kept, whatever its turns look like.
 *  2. **The turns inside it.** An in-flight turn whose lease has expired is
 *     swept on its own terms: a turn that never reached the provider is
 *     abandoned (and its guard slot given back), and a turn that may have
 *     reached the provider is marked *ambiguous* - never retried, because a
 *     lost response does not mean an unbilled request.
 *
 * The function is pure: it decides, and the caller acts. That keeps the
 * policy testable without a Durable Object.
 */
export function planExpiredGameSweep(
  state: Pick<GameState, 'createdAt' | 'updatedAt' | 'idempotency'>,
  now: number,
  ttlMs: number,
): GameSweepPlan {
  const gameExpired = isGameExpired(state, now, ttlMs);

  const expiredLeases: ExpiredLease[] = [];
  for (const [recordKey, record] of Object.entries(state.idempotency)) {
    if (record.status !== 'in-flight') {
      continue;
    }
    const lease = record.leaseUntilAt;
    if (lease === undefined || lease > now) {
      continue;
    }
    expiredLeases.push({
      recordKey,
      branchId: record.branchId,
      fingerprint: record.fingerprint,
      reservationId: record.reservation?.reservationId ?? null,
      dispatchAttempted: record.dispatchAttempted === true,
    });
  }
  expiredLeases.sort((left, right) => (left.recordKey < right.recordKey ? -1 : 1));

  return { gameExpired, expiredLeases };
}
