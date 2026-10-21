/**
 * The game Durable Object's client for the deployment-wide inference guard.
 *
 * Every billable provider call must ask the guard for permission first, and
 * give the slot back afterwards. This module is the whole of that contract:
 * it resolves the guard's Durable Object namespace, speaks its two internal
 * endpoints, and never lets a transport failure turn into an open door.
 *
 * ## Failing closed
 *
 * If the guard cannot be reached — no binding, a timeout, a malformed
 * answer — a **billable** call is denied. Failing open would mean that
 * anybody who could make the guard unreachable could then spend the
 * deployment's money freely, which is exactly the failure this guard exists
 * to prevent.
 *
 * A **non-billable** call is allowed: it costs the deployment nothing, so
 * there is nothing to protect by refusing it, and the deterministic mock
 * provider must keep working when the guard is down.
 *
 * ## What is never sent
 *
 * A credential never crosses this boundary. The request carries the session
 * identifier, two booleans and the request id — nothing that a provider
 * would recognise as a key.
 */

import type { WorkerEnv } from '../env.js';
import type { GuardDenialReason } from '../security/inference-guard.js';

/**
 * The name of the single Durable Object instance that holds the guard state.
 *
 * Every caller reaches the same instance, and therefore the same counters.
 */
export const GUARD_OBJECT_NAME = 'deployment';

/** The origin used for the guard's internal requests. */
const GUARD_ORIGIN = 'https://inference-guard.internal';

/** Why a reservation was refused. */
export type GuardDenial = GuardDenialReason | 'guard-unavailable';

/** The outcome of asking the guard for permission to call a provider. */
export interface GuardReservation {
  /** Whether the provider call may proceed. */
  readonly allowed: boolean;
  /** Why it was refused. Absent when it was allowed. */
  readonly reason?: GuardDenial;
  /** Billable calls still available in the current window, when known. */
  readonly remaining?: number;
}

/**
 * Asks the guard whether a provider call may proceed, and charges it if so.
 *
 * @param env the worker environment, carrying the guard binding.
 * @param request what the call is for. `billable` says whether the call
 * costs the deployment money; `visitorCredential` says whether the caller
 * supplied their own provider key, which is the difference between a
 * visitor paying their own way and the deployment paying for them.
 */
export async function reserveInference(
  env: WorkerEnv,
  request: {
    readonly sessionId: string;
    readonly billable: boolean;
    readonly visitorCredential: boolean;
    readonly requestId: string;
  },
): Promise<GuardReservation> {
  const namespace = env.INFERENCE_GUARD;
  if (namespace === undefined) {
    return unreachable(request.billable);
  }

  let response: Response;
  try {
    const stub = namespace.get(namespace.idFromName(GUARD_OBJECT_NAME));
    response = await stub.fetch(`${GUARD_ORIGIN}/reserve`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId: request.sessionId,
        billable: request.billable,
        visitorCredential: request.visitorCredential,
        requestId: request.requestId,
      }),
    });
  } catch {
    return unreachable(request.billable);
  }

  if (!response.ok) {
    return unreachable(request.billable);
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return unreachable(request.billable);
  }

  const parsed = readReservation(payload);
  if (parsed === undefined) {
    return unreachable(request.billable);
  }
  return parsed;
}

/**
 * Gives the guard's concurrency slot back.
 *
 * Releasing is best-effort and never throws: a slot that is never returned
 * makes the guard *stricter*, which is the safe direction, and a game must
 * not fail because a slot could not be returned.
 */
export async function releaseInference(env: WorkerEnv, sessionId: string): Promise<void> {
  const namespace = env.INFERENCE_GUARD;
  if (namespace === undefined) {
    return;
  }
  try {
    const stub = namespace.get(namespace.idFromName(GUARD_OBJECT_NAME));
    await stub.fetch(`${GUARD_ORIGIN}/release`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId }),
    });
  } catch {
    // A slot that could not be returned stays taken. That is the safe
    // direction: the deployment does fewer billable calls, never more.
  }
}

/**
 * The answer when the guard could not be reached.
 *
 * Billable calls are refused; calls that cost the deployment nothing are
 * allowed.
 */
function unreachable(billable: boolean): GuardReservation {
  if (billable) {
    return { allowed: false, reason: 'guard-unavailable' };
  }
  return { allowed: true };
}

/** The denials the guard may report. */
const DENIALS: readonly GuardDenial[] = [
  'sponsored-disabled',
  'deployment-budget',
  'too-many-in-flight',
  'guard-unavailable',
];

/** Reads the guard's answer, or `undefined` when it is not one. */
function readReservation(payload: unknown): GuardReservation | undefined {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    return undefined;
  }
  const record = payload as Record<string, unknown>;
  if (typeof record.allowed !== 'boolean') {
    return undefined;
  }
  const allowed = record.allowed;
  const reason = record.reason;
  const remaining = record.remaining;
  return {
    allowed,
    ...(typeof reason === 'string' && isDenial(reason) ? { reason } : {}),
    ...(typeof remaining === 'number' ? { remaining } : {}),
  };
}

/** Narrows an unknown string to a denial the guard may report. */
function isDenial(value: string): value is GuardDenial {
  return (DENIALS as readonly string[]).includes(value);
}
