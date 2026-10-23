import type { WorkerEnv } from '../env.js';
import type { GuardDenialReason, GuardReleaseOutcome } from '../security/inference-guard.js';

export const GUARD_OBJECT_NAME = 'deployment';
const GUARD_ORIGIN = 'https://inference-guard.internal';

export type GuardDenial = GuardDenialReason | 'guard-unavailable';

export interface GuardReservation {
  readonly allowed: boolean;
  readonly reason?: GuardDenial;
  readonly remaining?: number;
  readonly reservationId?: string;
}

export async function reserveInference(
  env: WorkerEnv,
  request: {
    readonly sessionId: string;
    readonly billable: boolean;
    readonly visitorCredential: boolean;
    readonly requestId: string;
    readonly gameId?: string;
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
        ...(request.gameId === undefined ? {} : { gameId: request.gameId }),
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

export async function releaseInferenceSlot(
  env: WorkerEnv,
  request: { readonly reservationId: string; readonly outcome: GuardReleaseOutcome },
): Promise<{ readonly released: boolean }> {
  const namespace = env.INFERENCE_GUARD;
  if (namespace === undefined) {
    return { released: false };
  }
  try {
    const stub = namespace.get(namespace.idFromName(GUARD_OBJECT_NAME));
    const response = await stub.fetch(`${GUARD_ORIGIN}/release`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        reservationId: request.reservationId,
        outcome: request.outcome,
      }),
    });
    if (!response.ok) {
      return { released: false };
    }
    const payload = await response.json();
    if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
      return { released: false };
    }
    const released = (payload as Record<string, unknown>).released;
    return { released: released === true };
  } catch {
    return { released: false };
  }
}

/** @deprecated Use releaseInferenceSlot. No-op for compat. */
export async function releaseInference(env: WorkerEnv, sessionId: string): Promise<void> {
  void env;
  void sessionId;
  await Promise.resolve();
  return;
}

function unreachable(billable: boolean): GuardReservation {
  if (billable) {
    return { allowed: false, reason: 'guard-unavailable' };
  }
  return { allowed: true };
}

const DENIALS: readonly GuardDenial[] = [
  'sponsored-disabled',
  'deployment-budget',
  'too-many-in-flight',
  'guard-unavailable',
];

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
  const reservationId = record.reservationId;
  return {
    allowed,
    ...(typeof reason === 'string' && isDenial(reason) ? { reason } : {}),
    ...(typeof remaining === 'number' ? { remaining } : {}),
    ...(typeof reservationId === 'string' ? { reservationId } : {}),
  };
}

function isDenial(value: string): value is GuardDenial {
  return (DENIALS as readonly string[]).includes(value);
}

export type { GuardReleaseOutcome } from '../security/inference-guard.js';
