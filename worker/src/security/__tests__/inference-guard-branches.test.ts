/**
 * The remaining branches of the inference guard.
 *
 * The guard has three refusal reasons and one allowance, and every one of
 * them has to *sweep* the expired reservations on the way. The sweep is the
 * part that is easy to get wrong: a refusal that forgot to sweep would keep
 * a dead lease alive for ever and lock the deployment out.
 *
 * These tests cover the sweep on each path, the reading of the deployment's
 * configuration, and the refusals the Durable Object makes on a malformed
 * request.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { WorkerEnv } from '../../env.js';
import {
  GUARD_LEASE_MS,
  GUARD_STATE_KEY,
  GUARD_WINDOW_MS,
  InferenceGuard,
  decideReservation,
  initialGuardState,
  readGuardLimits,
  type GuardLimits,
  type GuardState,
} from '../inference-guard.js';

const LIMITS: GuardLimits = {
  sponsoredEnabled: true,
  hourlyBudget: 3,
  maxInFlight: 2,
  maxByokInFlight: 2,
};

const START = 1_000_000;

/** A state with one expired reservation and one live one. */
function stateWith(used: number, liveCount: number): GuardState {
  const reservations = [
    {
      id: 'res-dead',
      reservedAt: START - 10,
      expiresAt: START - 1,
      sponsored: true,
      visitorCredential: false,
    },
    ...Array.from({ length: liveCount }, (_unused, index) => ({
      id: `res-live-${index}`,
      reservedAt: START,
      expiresAt: START + GUARD_LEASE_MS,
      sponsored: false,
      visitorCredential: true,
    })),
  ];
  return { windowStartedAt: START, used, reservations };
}

describe('the sweep on every path', () => {
  it('sweeps the expired reservations even when the call is not billable', () => {
    const state = stateWith(1, 0);

    const decision = decideReservation(
      state,
      { billable: false, visitorCredential: false },
      LIMITS,
      START,
    );

    expect(decision.allowed).toBe(true);
    // The expired entry is gone even though nothing was reserved.
    expect(decision.nextState.reservations).toHaveLength(0);
    expect(decision.inFlight).toBe(0);
  });

  it('sweeps the expired reservations even when sponsored inference is off', () => {
    const state = stateWith(0, 0);

    const decision = decideReservation(
      state,
      { billable: true, visitorCredential: false },
      { ...LIMITS, sponsoredEnabled: false },
      START,
    );

    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe('sponsored-disabled');
    expect(decision.nextState.reservations).toHaveLength(0);
  });

  it('sweeps the expired reservations even when the budget is exhausted', () => {
    const state = stateWith(99, 0);

    const decision = decideReservation(
      state,
      { billable: true, visitorCredential: false },
      LIMITS,
      START,
    );

    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe('deployment-budget');
    expect(decision.nextState.reservations).toHaveLength(0);
  });

  it('sweeps the expired reservations even when too many calls are in flight', () => {
    const state = stateWith(0, 2);

    const decision = decideReservation(
      state,
      { billable: true, visitorCredential: true },
      LIMITS,
      START,
    );

    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe('too-many-in-flight');
    // The dead lease is gone; the two live ones are still counted.
    expect(decision.nextState.reservations).toHaveLength(2);
    expect(decision.inFlight).toBe(2);
  });

  it('sweeps the expired reservations even when too many BYOK calls are in flight', () => {
    const state = stateWith(0, 2);

    const decision = decideReservation(
      state,
      { billable: true, visitorCredential: true },
      { ...LIMITS, maxInFlight: 10, maxByokInFlight: 2 },
      START,
    );

    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe('too-many-in-flight');
    expect(decision.nextState.reservations).toHaveLength(2);
  });

  it('starts a fresh window for a call that is not billable when the hour has passed', () => {
    const state: GuardState = {
      windowStartedAt: START - GUARD_WINDOW_MS - 1,
      used: 99,
      reservations: [],
    };

    const decision = decideReservation(
      state,
      { billable: false, visitorCredential: false },
      LIMITS,
      START,
    );

    // The budget of the expired window is not charged to anybody.
    expect(decision.remaining).toBe(LIMITS.hourlyBudget);
    expect(decision.resetsAt).toBe(START + GUARD_WINDOW_MS);
  });
});

describe('minting a reservation id', () => {
  it('mints an id of its own when the caller does not supply one', () => {
    const decision = decideReservation(
      initialGuardState(START),
      { billable: true, visitorCredential: true },
      LIMITS,
      START,
    );

    expect(decision.allowed).toBe(true);
    expect(decision.reservationId).toMatch(/^res-/);
    expect(decision.nextState.reservations[0]?.id).toBe(decision.reservationId);
  });
});

describe("reading the deployment's configuration", () => {
  it('reads every spelling of "on"', () => {
    for (const value of ['true', 'TRUE', '1', 'yes', 'on']) {
      expect(readGuardLimits({ SPONSORED_INFERENCE_ENABLED: value }).sponsoredEnabled, value).toBe(
        true,
      );
    }
  });

  it('reads every spelling of "off"', () => {
    for (const value of ['false', 'FALSE', '0', 'no', 'off']) {
      expect(readGuardLimits({ SPONSORED_INFERENCE_ENABLED: value }).sponsoredEnabled, value).toBe(
        false,
      );
    }
  });
});

// ── The Durable Object ──────────────────────────────────────────────────────

class FakeStorage {
  readonly #data = new Map<string, unknown>();
  get(key: string): Promise<GuardState | undefined> {
    return Promise.resolve(this.#data.get(key) as GuardState | undefined);
  }
  put(key: string, value: unknown): Promise<void> {
    this.#data.set(key, value);
    return Promise.resolve();
  }
  transaction<T>(run: (txn: FakeStorage) => Promise<T>): Promise<T> {
    return run(this);
  }
}

function guardOver(env: WorkerEnv): { guard: InferenceGuard; storage: FakeStorage } {
  const storage = new FakeStorage();
  const ctx = { storage } as unknown as DurableObjectState;
  return { guard: new InferenceGuard(ctx, env), storage };
}

function internal(path: string, body: unknown): Request {
  return new Request(`https://inference-guard.internal${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

describe('the guard Durable Object refuses what it cannot understand', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('refuses a reservation whose session identifier is not a string', async () => {
    const { guard } = guardOver({ SPONSORED_INFERENCE_ENABLED: 'true' });

    const response = await guard.fetch(
      internal('/reserve', { sessionId: 42, billable: true, visitorCredential: true }),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ reason: 'malformed-request' });
  });

  it('refuses a reservation whose game identifier is not a string', async () => {
    const { guard } = guardOver({ SPONSORED_INFERENCE_ENABLED: 'true' });

    const response = await guard.fetch(
      internal('/reserve', { sessionId: 's-1', gameId: 42, billable: true }),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ reason: 'malformed-request' });
  });

  it('refuses a reservation whose body is not an object', async () => {
    const { guard } = guardOver({ SPONSORED_INFERENCE_ENABLED: 'true' });

    const response = await guard.fetch(internal('/reserve', [1, 2, 3]));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ reason: 'malformed-request' });
  });

  it('refuses a release that is not a POST', async () => {
    const { guard } = guardOver({});

    const response = await guard.fetch(
      new Request('https://inference-guard.internal/release', { method: 'GET' }),
    );

    expect(response.status).toBe(405);
    await expect(response.json()).resolves.toMatchObject({ reason: 'method-not-allowed' });
  });

  it('refuses a release whose body is not JSON', async () => {
    const { guard } = guardOver({});

    const response = await guard.fetch(internal('/release', 'not json at all'));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ reason: 'malformed-request' });
  });

  it('refuses a release whose outcome is not one of the three', async () => {
    const { guard } = guardOver({});

    const response = await guard.fetch(
      internal('/release', { reservationId: 'res-1', outcome: 'maybe' }),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ reason: 'malformed-request' });
  });
});

describe('the release reports the remaining budget', () => {
  it('reports a full budget once the window has expired', async () => {
    const { guard, storage } = guardOver({ INFERENCE_HOURLY_BUDGET: '5' });
    await storage.put(GUARD_STATE_KEY, {
      windowStartedAt: Date.now() - GUARD_WINDOW_MS - 1,
      used: 5,
      reservations: [],
    });

    const response = await guard.fetch(
      internal('/release', { reservationId: 'res-unknown', outcome: 'post-dispatch' }),
    );

    expect(response.status).toBe(200);
    const body: Record<string, unknown> = await response.json();
    // The expired window's usage is not charged to the new one.
    expect(body.remaining).toBe(5);
  });
});

describe('the decision log line', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('carries no request id when the request has none', async () => {
    const lines: string[] = [];
    vi.spyOn(console, 'info').mockImplementation((line: unknown) => {
      lines.push(String(line));
    });

    const { guard } = guardOver({ SPONSORED_INFERENCE_ENABLED: 'true' });
    await guard.fetch(
      internal('/reserve', { sessionId: 's-1', billable: true, visitorCredential: true }),
    );

    const logged = JSON.parse(lines[0] ?? '{}') as Record<string, unknown>;
    expect(logged.requestId).toBeUndefined();
  });

  it('carries no request id when the request id is blank', async () => {
    const lines: string[] = [];
    vi.spyOn(console, 'info').mockImplementation((line: unknown) => {
      lines.push(String(line));
    });

    const { guard } = guardOver({ SPONSORED_INFERENCE_ENABLED: 'true' });
    await guard.fetch(
      internal('/reserve', {
        sessionId: 's-1',
        billable: true,
        visitorCredential: true,
        requestId: '   ',
      }),
    );

    const logged = JSON.parse(lines[0] ?? '{}') as Record<string, unknown>;
    expect(logged.requestId).toBeUndefined();
  });
});
