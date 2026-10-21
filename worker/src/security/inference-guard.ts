/**
 * The deployment-wide inference guard.
 *
 * The budget that used to bound billable provider calls is stored **per game**,
 * so creating a new game resets it: an anonymous caller could mint unbounded
 * billable inference simply by creating games, and the per-game counter
 * bounded nothing at the deployment level. This Durable Object is the
 * deployment-wide counter that replaces it.
 *
 * It holds one small piece of state — how much has been spent in the current
 * hourly window, and how many provider calls are in flight — and it answers
 * two questions:
 *
 *  - `POST /reserve` — may this provider call proceed, and if so, charge it;
 *  - `POST /release` — the call has finished; give the concurrency slot back.
 *
 * Three policies are enforced, in this order:
 *
 *  1. **A non-billable provider is always allowed**, is never counted, and
 *     never touches the concurrency counter. The deterministic mock provider
 *     costs the deployment nothing.
 *  2. **A billable call on the deployment's own credentials needs explicit
 *     sponsorship.** Unless `SPONSORED_INFERENCE_ENABLED` is on, a billable
 *     call made *without* a visitor credential is refused. This is the gate
 *     that stops an anonymous caller from spending the owner's money: by
 *     default the deployment's paid credentials are never spent on a
 *     visitor's behalf.
 *  3. **The deployment's hourly budget and its concurrency cap** are enforced
 *     across every game at once, so neither a new game nor a new session can
 *     reset them.
 *
 * The decision itself is a pure function ({@link decideReservation}) so that
 * the policy can be tested without a runtime. This module is only the
 * mechanism that makes the decision atomic and durable.
 *
 * ## What is never written down
 *
 * The guard's state contains counters and nothing else. A visitor credential
 * is never sent to the guard, and the session identifier that travels with a
 * reservation is never stored and never logged — it authorises actions on a
 * game, so it is treated as a secret everywhere it goes.
 */

import { readNumber, type WorkerEnv } from '../env.js';
import { logEvent } from '../services/log.js';

/** The window over which the deployment-wide budget is counted. */
export const GUARD_WINDOW_MS = 60 * 60 * 1000;

/**
 * Whether the deployment's own credentials may be spent on a visitor's
 * behalf. Off by default.
 */
export const DEFAULT_SPONSORED_INFERENCE_ENABLED = false;

/** The default number of billable provider calls the deployment may make per hour. */
export const DEFAULT_INFERENCE_HOURLY_BUDGET = 200;

/** The default number of billable provider calls that may be in flight at once. */
export const DEFAULT_MAX_INFLIGHT_PROVIDER_CALLS = 4;

/** The key the guard's state is stored under. */
export const GUARD_STATE_KEY = 'inference-guard-state';

/** The state the guard holds. One instance of it serves the whole deployment. */
export interface GuardState {
  /** Epoch ms at which the current hourly window began. */
  readonly windowStartedAt: number;
  /** Billable provider calls made in the current window. */
  readonly used: number;
  /** Provider calls currently in flight. */
  readonly inFlight: number;
}

/** Why a reservation was refused. */
export type GuardDenialReason = 'sponsored-disabled' | 'deployment-budget' | 'too-many-in-flight';

/** The limits the guard enforces. */
export interface GuardLimits {
  /** Whether the deployment's own credentials may be spent on a visitor's behalf. */
  readonly sponsoredEnabled: boolean;
  /** Maximum billable provider calls per hour across the whole deployment. */
  readonly hourlyBudget: number;
  /** Maximum billable provider calls in flight across the whole deployment. */
  readonly maxInFlight: number;
}

/** What a reservation asks for. */
export interface GuardRequest {
  /** Whether the provider call costs the deployment money. */
  readonly billable: boolean;
  /** Whether the caller supplied their own provider credential. */
  readonly visitorCredential: boolean;
}

/** The outcome of a reservation. */
export interface GuardDecision {
  /** Whether the provider call may proceed. */
  readonly allowed: boolean;
  /** Why it was refused. Absent when it was allowed. */
  readonly reason: GuardDenialReason | undefined;
  /** Billable calls still available in the current window, after this decision. */
  readonly remaining: number;
  /** Epoch ms at which the current window ends. */
  readonly resetsAt: number;
  /** Provider calls in flight, after this decision. */
  readonly inFlight: number;
  /**
   * The state to persist.
   *
   * It is the *same object* as the state that was read when nothing changed,
   * so the caller can skip the write — and, more importantly, a refusal
   * never writes anything at all.
   */
  readonly nextState: GuardState;
}

/** The body the guard accepts on `POST /reserve`. */
export interface GuardReserveBody {
  /** The session the reservation is for. Never stored, never logged. */
  readonly sessionId?: unknown;
  /** Whether the provider call costs the deployment money. */
  readonly billable?: unknown;
  /** Whether the caller supplied their own provider credential. */
  readonly visitorCredential?: unknown;
  /** The request id, for the log line. */
  readonly requestId?: unknown;
}

/** The body the guard answers with. */
export interface GuardResponseBody {
  /** Whether the provider call may proceed. */
  readonly allowed: boolean;
  /** Why it was refused. Absent when it was allowed. */
  readonly reason?: GuardDenialReason;
  /** Billable calls still available in the current window. */
  readonly remaining: number;
  /** Epoch ms at which the current window ends. */
  readonly resetsAt: number;
  /** Provider calls currently in flight. */
  readonly inFlight: number;
}

/** The state the guard starts with. */
export function initialGuardState(now: number = Date.now()): GuardState {
  return { windowStartedAt: now, used: 0, inFlight: 0 };
}

/**
 * Decides whether a provider call may proceed.
 *
 * This is the whole policy, and it is pure: given a state, a request, the
 * limits and the time, it returns the decision and the state that should be
 * stored. The Durable Object exists only to make this atomic.
 *
 * The order of the checks matters. The sponsorship gate comes first, so that
 * a deployment which has not opted into sponsored inference never reveals
 * anything else about its budget: the answer is always the same, whatever
 * the counters say.
 */
export function decideReservation(
  state: GuardState,
  request: GuardRequest,
  limits: GuardLimits,
  now: number,
): GuardDecision {
  const windowExpired = now - state.windowStartedAt >= GUARD_WINDOW_MS;
  const windowStartedAt = windowExpired ? now : state.windowStartedAt;
  const used = windowExpired ? 0 : state.used;
  const resetsAt = windowStartedAt + GUARD_WINDOW_MS;
  const remaining = Math.max(0, limits.hourlyBudget - used);

  // A provider that costs the deployment nothing is always allowed, is never
  // counted against the budget, and never takes a concurrency slot.
  if (!request.billable) {
    return {
      allowed: true,
      reason: undefined,
      remaining,
      resetsAt,
      inFlight: state.inFlight,
      nextState: state,
    };
  }

  // The deployment's own paid credentials are not spent on a visitor's
  // behalf unless the deployment has explicitly opted in.
  if (!request.visitorCredential && !limits.sponsoredEnabled) {
    return {
      allowed: false,
      reason: 'sponsored-disabled',
      remaining,
      resetsAt,
      inFlight: state.inFlight,
      nextState: state,
    };
  }

  // The deployment's hourly budget, counted across every game at once.
  if (used >= limits.hourlyBudget) {
    return {
      allowed: false,
      reason: 'deployment-budget',
      remaining: 0,
      resetsAt,
      inFlight: state.inFlight,
      nextState: state,
    };
  }

  // The deployment's concurrency cap, counted across every game at once.
  if (state.inFlight >= limits.maxInFlight) {
    return {
      allowed: false,
      reason: 'too-many-in-flight',
      remaining,
      resetsAt,
      inFlight: state.inFlight,
      nextState: state,
    };
  }

  return {
    allowed: true,
    reason: undefined,
    remaining: Math.max(0, limits.hourlyBudget - used - 1),
    resetsAt,
    inFlight: state.inFlight + 1,
    nextState: { windowStartedAt, used: used + 1, inFlight: state.inFlight + 1 },
  };
}

/**
 * Gives a concurrency slot back.
 *
 * The count never goes below zero: a release for a call that was never
 * reserved must not let somebody else's slot be taken away.
 */
export function applyRelease(state: GuardState): GuardState {
  if (state.inFlight <= 0) {
    return state;
  }
  return { ...state, inFlight: state.inFlight - 1 };
}

/** Reads the guard's limits from the environment. */
export function readGuardLimits(env: WorkerEnv): GuardLimits {
  return {
    sponsoredEnabled: readBoolean(
      env.SPONSORED_INFERENCE_ENABLED,
      DEFAULT_SPONSORED_INFERENCE_ENABLED,
    ),
    hourlyBudget: readNumber(env.INFERENCE_HOURLY_BUDGET, DEFAULT_INFERENCE_HOURLY_BUDGET, {
      min: 0,
      max: 1_000_000,
    }),
    maxInFlight: readNumber(
      env.GLOBAL_MAX_INFLIGHT_PROVIDER_CALLS,
      DEFAULT_MAX_INFLIGHT_PROVIDER_CALLS,
      { min: 1, max: 1_000 },
    ),
  };
}

/**
 * Reads a boolean environment variable.
 *
 * Anything that is not recognisably true or false falls back to the default,
 * so a typo cannot accidentally enable sponsored inference.
 */
function readBoolean(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined) {
    return fallback;
  }
  const value = raw.trim().toLowerCase();
  if (value === '') {
    return fallback;
  }
  if (value === 'true' || value === '1' || value === 'yes' || value === 'on') {
    return true;
  }
  if (value === 'false' || value === '0' || value === 'no' || value === 'off') {
    return false;
  }
  return fallback;
}

/**
 * The Durable Object that guards every billable provider call.
 *
 * One instance serves the whole deployment. It is addressed by name, so
 * every caller reaches the same object and therefore the same counters.
 */
export class InferenceGuard {
  readonly #ctx: DurableObjectState;
  readonly #env: WorkerEnv;

  constructor(ctx: DurableObjectState, env: WorkerEnv) {
    this.#ctx = ctx;
    this.#env = env;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/reserve') {
      return this.#reserve(request);
    }
    if (url.pathname === '/release') {
      return this.#release(request);
    }
    return json({ allowed: false, reason: 'unknown-route' }, 404);
  }

  /** Reserves the right to make one provider call. */
  async #reserve(request: Request): Promise<Response> {
    if (request.method !== 'POST') {
      return json({ allowed: false, reason: 'method-not-allowed' }, 405);
    }

    const body = await readBody(request);
    if (body === undefined) {
      return json({ allowed: false, reason: 'malformed-request' }, 400);
    }
    // The session identifier travels with the reservation so the two ends can
    // be correlated, but the decision is deployment-wide and does not depend
    // on it. It is never stored and never logged.
    if (body.sessionId !== undefined && typeof body.sessionId !== 'string') {
      return json({ allowed: false, reason: 'malformed-request' }, 400);
    }

    const now = Date.now();
    const limits = readGuardLimits(this.#env);
    const reservation: GuardRequest = {
      billable: body.billable === true,
      visitorCredential: body.visitorCredential === true,
    };

    // The arithmetic happens inside the transaction, so two concurrent
    // reservations cannot both pass the budget check: the transaction
    // serialises the read-modify-write, and a retried transaction re-reads
    // the state it is retrying against.
    const decision = await this.#ctx.storage.transaction(async (txn) => {
      const current = (await txn.get<GuardState>(GUARD_STATE_KEY)) ?? initialGuardState(now);
      const outcome = decideReservation(current, reservation, limits, now);
      if (outcome.nextState !== current) {
        await txn.put(GUARD_STATE_KEY, outcome.nextState);
      }
      return outcome;
    });

    const used = limits.hourlyBudget - decision.remaining;
    logDecision({
      allowed: decision.allowed,
      reason: decision.reason,
      requestId: readText(body.requestId),
      used,
      remaining: decision.remaining,
      inFlight: decision.inFlight,
    });

    return json(decisionBody(decision));
  }

  /** Gives the concurrency slot back once the provider call has finished. */
  async #release(request: Request): Promise<Response> {
    if (request.method !== 'POST') {
      return json({ allowed: false, reason: 'method-not-allowed' }, 405);
    }

    const body = await readBody(request);
    if (
      body === undefined ||
      (body.sessionId !== undefined && typeof body.sessionId !== 'string')
    ) {
      return json({ allowed: false, reason: 'malformed-request' }, 400);
    }

    const now = Date.now();
    const limits = readGuardLimits(this.#env);

    const next = await this.#ctx.storage.transaction(async (txn) => {
      const current = (await txn.get<GuardState>(GUARD_STATE_KEY)) ?? initialGuardState(now);
      const released = applyRelease(current);
      if (released !== current) {
        await txn.put(GUARD_STATE_KEY, released);
      }
      return released;
    });

    const windowExpired = now - next.windowStartedAt >= GUARD_WINDOW_MS;
    const used = windowExpired ? 0 : next.used;
    const remaining = Math.max(0, limits.hourlyBudget - used);

    logDecision({
      allowed: true,
      reason: undefined,
      requestId: undefined,
      used,
      remaining,
      inFlight: next.inFlight,
    });

    return json({
      allowed: true,
      remaining,
      resetsAt: next.windowStartedAt + GUARD_WINDOW_MS,
      inFlight: next.inFlight,
    });
  }
}

/** Builds the body the guard answers with. */
function decisionBody(decision: GuardDecision): GuardResponseBody {
  if (decision.reason === undefined) {
    return {
      allowed: decision.allowed,
      remaining: decision.remaining,
      resetsAt: decision.resetsAt,
      inFlight: decision.inFlight,
    };
  }
  return {
    allowed: decision.allowed,
    reason: decision.reason,
    remaining: decision.remaining,
    resetsAt: decision.resetsAt,
    inFlight: decision.inFlight,
  };
}

/**
 * Writes one structured log line for a decision.
 *
 * The line carries the decision, the reason, the counters and the request id.
 * It never carries a credential, a session identifier or a session token.
 */
function logDecision(options: {
  readonly allowed: boolean;
  readonly reason: GuardDenialReason | undefined;
  readonly requestId: string | undefined;
  readonly used: number;
  readonly remaining: number;
  readonly inFlight: number;
}): void {
  logEvent({
    event: options.allowed ? 'decision' : 'error',
    requestId: options.requestId,
    outcome: options.allowed ? 'allowed' : 'denied',
    ...(options.reason === undefined ? {} : { errorCode: options.reason }),
    detail: `used=${options.used} remaining=${options.remaining} inFlight=${options.inFlight}`,
  });
}

/** Reads a JSON object body, or `undefined` when it is not one. */
async function readBody(request: Request): Promise<GuardReserveBody | undefined> {
  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return undefined;
  }
  return parsed;
}

/** Reads an optional text field. */
function readText(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

/** Builds a JSON response. */
function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}
