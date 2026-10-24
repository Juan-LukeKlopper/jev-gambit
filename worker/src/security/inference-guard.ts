/**
 * The deployment-wide inference guard.
 *
 * The guard holds a ledger of reservations rather than bare counters: every
 * billable provider call takes a guard-issued reservation id, and releases it
 * by that exact id. See ADR-013.
 */

import { readNumber, type WorkerEnv } from '../env.js';
import { logEvent } from '../services/log.js';

/** The window over which the deployment-wide budget is counted. */
export const GUARD_WINDOW_MS = 60 * 60 * 1000;

/** Lease length for a reservation's concurrency slot. */
export const GUARD_LEASE_MS = 120_000;

export const DEFAULT_SPONSORED_INFERENCE_ENABLED = false;
export const DEFAULT_INFERENCE_HOURLY_BUDGET = 200;
export const DEFAULT_MAX_INFLIGHT_PROVIDER_CALLS = 4;
export const DEFAULT_MAX_BYOK_INFLIGHT_PROVIDER_CALLS = 8;

export const GUARD_STATE_KEY = 'inference-guard-state';

export interface GuardReservationEntry {
  readonly id: string;
  readonly reservedAt: number;
  readonly expiresAt: number;
  readonly sponsored: boolean;
  readonly visitorCredential: boolean;
  readonly gameId?: string;
}

export interface GuardState {
  readonly windowStartedAt: number;
  readonly used: number;
  readonly reservations: readonly GuardReservationEntry[];
}

export type GuardDenialReason = 'sponsored-disabled' | 'deployment-budget' | 'too-many-in-flight';

export interface GuardLimits {
  readonly sponsoredEnabled: boolean;
  readonly hourlyBudget: number;
  readonly maxInFlight: number;
  readonly maxByokInFlight: number;
}

export interface GuardRequest {
  readonly billable: boolean;
  readonly visitorCredential: boolean;
  readonly gameId?: string;
}

export type GuardReleaseOutcome = 'pre-dispatch-failure' | 'post-dispatch' | 'ambiguous';

export interface GuardDecision {
  readonly allowed: boolean;
  readonly reason: GuardDenialReason | undefined;
  readonly reservationId?: string;
  readonly remaining: number;
  readonly resetsAt: number;
  readonly inFlight: number;
  readonly nextState: GuardState;
}

export interface GuardReserveBody {
  readonly sessionId?: unknown;
  readonly billable?: unknown;
  readonly visitorCredential?: unknown;
  readonly requestId?: unknown;
  readonly gameId?: unknown;
}

export interface GuardReleaseBody {
  readonly reservationId?: unknown;
  readonly outcome?: unknown;
  readonly sessionId?: unknown;
}

export interface GuardResponseBody {
  readonly allowed: boolean;
  readonly reason?: GuardDenialReason;
  readonly reservationId?: string;
  readonly remaining: number;
  readonly resetsAt: number;
  readonly inFlight: number;
  readonly released?: boolean;
  readonly refunded?: boolean;
}

export function initialGuardState(now: number = Date.now()): GuardState {
  return { windowStartedAt: now, used: 0, reservations: [] };
}

function sweepExpired(
  entries: readonly GuardReservationEntry[],
  now: number,
): readonly GuardReservationEntry[] {
  return entries.filter((e) => e.expiresAt > now);
}

export function decideReservation(
  state: GuardState,
  request: GuardRequest,
  limits: GuardLimits,
  now: number,
  mintId?: () => string,
): GuardDecision {
  const mint = mintId ?? (() => `res-${Math.random().toString(36).slice(2)}`);
  const windowExpired = now - state.windowStartedAt >= GUARD_WINDOW_MS;
  const windowStartedAt = windowExpired ? now : state.windowStartedAt;
  const used0 = windowExpired ? 0 : state.used;
  const liveReservations = sweepExpired(state.reservations, now);
  const resetsAt = windowStartedAt + GUARD_WINDOW_MS;
  const remaining = Math.max(0, limits.hourlyBudget - used0);

  void windowExpired;

  // non-billable: always allowed, no entry, no budget, no slot; sweep expired
  if (!request.billable) {
    const changed = liveReservations.length !== state.reservations.length;
    const nextState = changed
      ? { windowStartedAt: state.windowStartedAt, used: state.used, reservations: liveReservations }
      : state;
    return {
      allowed: true,
      reason: undefined,
      remaining: Math.max(0, limits.hourlyBudget - (windowExpired ? 0 : state.used)),
      resetsAt: (windowExpired ? now : state.windowStartedAt) + GUARD_WINDOW_MS,
      inFlight: liveReservations.length,
      nextState,
    };
  }

  const sponsored = !request.visitorCredential;

  // sponsored gate
  if (!request.visitorCredential && !limits.sponsoredEnabled) {
    const changed = liveReservations.length !== state.reservations.length;
    const nextState = changed
      ? { windowStartedAt: state.windowStartedAt, used: state.used, reservations: liveReservations }
      : state;
    return {
      allowed: false,
      reason: 'sponsored-disabled',
      remaining,
      resetsAt,
      inFlight: liveReservations.length,
      nextState,
    };
  }

  // budget (sponsored only)
  if (sponsored && used0 >= limits.hourlyBudget) {
    const changed = liveReservations.length !== state.reservations.length;
    const nextState = changed
      ? { windowStartedAt: state.windowStartedAt, used: state.used, reservations: liveReservations }
      : state;
    return {
      allowed: false,
      reason: 'deployment-budget',
      remaining: 0,
      resetsAt,
      inFlight: liveReservations.length,
      nextState,
    };
  }

  // concurrency: sponsored live reservations < maxInFlight (P2R-001).
  //
  // The total-capacity check used to run for every billable request, including
  // visitor-credential ones, which made the BYOK cap unreachable: four BYOK
  // calls would exhaust the sponsored cap as a side effect. The two resources
  // are now tracked independently — sponsored calls count against maxInFlight,
  // visitor-funded calls against maxByokInFlight (below).
  const sponsoredLive = liveReservations.filter((e) => !e.visitorCredential).length;
  if (sponsored && sponsoredLive >= limits.maxInFlight) {
    const changed = liveReservations.length !== state.reservations.length;
    const nextState = changed
      ? { windowStartedAt: state.windowStartedAt, used: state.used, reservations: liveReservations }
      : state;
    return {
      allowed: false,
      reason: 'too-many-in-flight',
      remaining,
      resetsAt,
      inFlight: liveReservations.length,
      nextState,
    };
  }

  // BYOK concurrency
  if (request.visitorCredential) {
    const byokLive = liveReservations.filter((e) => e.visitorCredential).length;
    if (byokLive >= limits.maxByokInFlight) {
      const changed = liveReservations.length !== state.reservations.length;
      const nextState = changed
        ? {
            windowStartedAt: state.windowStartedAt,
            used: state.used,
            reservations: liveReservations,
          }
        : state;
      return {
        allowed: false,
        reason: 'too-many-in-flight',
        remaining,
        resetsAt,
        inFlight: liveReservations.length,
        nextState,
      };
    }
  }

  // allowed billable: append entry
  const id = mint();
  const entry: GuardReservationEntry = {
    id,
    reservedAt: now,
    expiresAt: now + GUARD_LEASE_MS,
    sponsored,
    visitorCredential: request.visitorCredential,
    ...(request.gameId === undefined ? {} : { gameId: request.gameId }),
  };
  const newReservations = [...liveReservations, entry];
  const newUsed = used0 + (sponsored ? 1 : 0);
  const nextState: GuardState = {
    windowStartedAt,
    used: newUsed,
    reservations: newReservations,
  };
  return {
    allowed: true,
    reason: undefined,
    reservationId: id,
    remaining: Math.max(0, limits.hourlyBudget - newUsed),
    resetsAt,
    inFlight: newReservations.length,
    nextState,
  };
}

export function applyRelease(
  state: GuardState,
  reservationId: string,
  outcome: GuardReleaseOutcome,
  now: number = Date.now(),
): { state: GuardState; released: boolean; refunded: boolean } {
  const live = sweepExpired(state.reservations, now);
  const sweptChanged = live.length !== state.reservations.length;
  const index = live.findIndex((e) => e.id === reservationId);
  if (index === -1) {
    const nextState = sweptChanged
      ? { windowStartedAt: state.windowStartedAt, used: state.used, reservations: live }
      : state;
    return { state: nextState, released: false, refunded: false };
  }
  // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
  const entry = live[index]!;
  const newReservations = live.filter((e) => e.id !== reservationId);
  let used = state.used;
  let refunded = false;
  if (outcome === 'pre-dispatch-failure' && entry.sponsored) {
    used = Math.max(0, used - 1);
    refunded = true;
  }
  const nextState: GuardState = {
    windowStartedAt: state.windowStartedAt,
    used,
    reservations: newReservations,
  };
  return { state: nextState, released: true, refunded };
}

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
      {
        min: 1,
        max: 1_000,
      },
    ),
    maxByokInFlight: readNumber(
      env.GLOBAL_MAX_BYOK_INFLIGHT_PROVIDER_CALLS,
      DEFAULT_MAX_BYOK_INFLIGHT_PROVIDER_CALLS,
      { min: 1, max: 1_000 },
    ),
  };
}

function readBoolean(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined) return fallback;
  const value = raw.trim().toLowerCase();
  if (value === '') return fallback;
  if (value === 'true' || value === '1' || value === 'yes' || value === 'on') return true;
  if (value === 'false' || value === '0' || value === 'no' || value === 'off') return false;
  return fallback;
}

export class InferenceGuard {
  readonly #ctx: DurableObjectState;
  readonly #env: WorkerEnv;

  constructor(ctx: DurableObjectState, env: WorkerEnv) {
    this.#ctx = ctx;
    this.#env = env;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/reserve') return this.#reserve(request);
    if (url.pathname === '/release') return this.#release(request);
    return json({ allowed: false, reason: 'unknown-route' }, 404);
  }

  async #reserve(request: Request): Promise<Response> {
    if (request.method !== 'POST')
      return json({ allowed: false, reason: 'method-not-allowed' }, 405);
    const body = await readBody(request);
    if (body === undefined) return json({ allowed: false, reason: 'malformed-request' }, 400);
    if (body.sessionId !== undefined && typeof body.sessionId !== 'string') {
      return json({ allowed: false, reason: 'malformed-request' }, 400);
    }
    if (body.gameId !== undefined && typeof body.gameId !== 'string') {
      return json({ allowed: false, reason: 'malformed-request' }, 400);
    }

    const now = Date.now();
    const limits = readGuardLimits(this.#env);
    const reservation: GuardRequest = {
      billable: body.billable === true,
      visitorCredential: body.visitorCredential === true,
      ...(typeof body.gameId === 'string' ? { gameId: body.gameId } : {}),
    };

    const decision = await this.#ctx.storage.transaction(async (txn) => {
      const current = (await txn.get<GuardState>(GUARD_STATE_KEY)) ?? initialGuardState(now);
      const outcome = decideReservation(current, reservation, limits, now, () =>
        crypto.randomUUID(),
      );
      if (outcome.nextState !== current) {
        await txn.put(GUARD_STATE_KEY, outcome.nextState);
      }
      return outcome;
    });

    logDecision({
      allowed: decision.allowed,
      reason: decision.reason,
      requestId: readText(body.requestId),
      used: decision.nextState.used,
      remaining: decision.remaining,
      inFlight: decision.inFlight,
    });

    // P2R-004: arm the sweep alarm so expired reservations are removed even
    // if no further traffic arrives. Scheduling an alarm must never fail a
    // reservation.
    await this.#scheduleSweep(decision.nextState);

    const resp: GuardResponseBody = {
      allowed: decision.allowed,
      ...(decision.reason === undefined ? {} : { reason: decision.reason }),
      ...(decision.reservationId === undefined ? {} : { reservationId: decision.reservationId }),
      remaining: decision.remaining,
      resetsAt: decision.resetsAt,
      inFlight: decision.inFlight,
    };
    return json(resp);
  }

  async #release(request: Request): Promise<Response> {
    if (request.method !== 'POST')
      return json({ allowed: false, reason: 'method-not-allowed' }, 405);
    const body = await readBodyRelease(request);
    if (body === undefined) return json({ allowed: false, reason: 'malformed-request' }, 400);
    if (typeof body.reservationId !== 'string') {
      return json({ allowed: false, reason: 'malformed-request' }, 400);
    }
    const outcome = body.outcome;
    if (
      outcome !== 'pre-dispatch-failure' &&
      outcome !== 'post-dispatch' &&
      outcome !== 'ambiguous'
    ) {
      return json({ allowed: false, reason: 'malformed-request' }, 400);
    }

    const now = Date.now();
    const limits = readGuardLimits(this.#env);

    const result = await this.#ctx.storage.transaction(async (txn) => {
      const current = (await txn.get<GuardState>(GUARD_STATE_KEY)) ?? initialGuardState(now);
      const released = applyRelease(current, body.reservationId as string, outcome, now);
      if (released.state !== current) {
        await txn.put(GUARD_STATE_KEY, released.state);
      }
      return released;
    });

    const state = result.state;
    const windowExpired = now - state.windowStartedAt >= GUARD_WINDOW_MS;
    const used = windowExpired ? 0 : state.used;
    const remaining = Math.max(0, limits.hourlyBudget - used);

    return json({
      allowed: true,
      released: result.released,
      refunded: result.refunded,
      remaining,
      resetsAt: state.windowStartedAt + GUARD_WINDOW_MS,
      inFlight: state.reservations.length,
    });
  }

  /**
   * The TTL sweep, on the Durable Object's alarm (P2R-004).
   *
   * Expired reservations are removed from the ledger on every reserve/release
   * call, but a deployment that goes quiet keeps stale rows in storage for
   * ever because no request ever arrives to sweep them. This alarm removes
   * them on the schedule, mirroring CreateGameLimiter.alarm.
   */
  async alarm(): Promise<void> {
    const now = Date.now();
    const state = await this.#ctx.storage.transaction(async (txn) => {
      const current = await txn.get<GuardState>(GUARD_STATE_KEY);
      if (current === undefined) return undefined;
      const live = sweepExpired(current.reservations, now);
      if (live.length === current.reservations.length) {
        return current;
      }
      const swept: GuardState = {
        windowStartedAt: current.windowStartedAt,
        used: current.used,
        reservations: live,
      };
      await txn.put(GUARD_STATE_KEY, swept);
      return swept;
    });
    if (state === undefined) return;
    await this.#scheduleSweep(state);
  }

  async #scheduleSweep(state: GuardState): Promise<void> {
    const next = state.reservations.reduce<number | undefined>(
      (acc, entry) => (acc === undefined || entry.expiresAt < acc ? entry.expiresAt : acc),
      undefined,
    );
    if (next === undefined) return;
    try {
      await this.#ctx.storage.setAlarm(next);
    } catch {
      // Scheduling an alarm must not fail a request path that calls here.
    }
  }
}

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
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
  return parsed as GuardReserveBody;
}

function readBodyRelease(request: Request): Promise<GuardReleaseBody | undefined> {
  return readBody(request).then((b) => {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
    return b as GuardReleaseBody | undefined;
  });
}

function readText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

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
