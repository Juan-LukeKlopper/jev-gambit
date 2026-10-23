import { afterEach, describe, expect, it, vi } from 'vitest';

import type { WorkerEnv } from '../../env.js';
import {
  DEFAULT_INFERENCE_HOURLY_BUDGET,
  DEFAULT_MAX_BYOK_INFLIGHT_PROVIDER_CALLS,
  DEFAULT_MAX_INFLIGHT_PROVIDER_CALLS,
  DEFAULT_SPONSORED_INFERENCE_ENABLED,
  GUARD_LEASE_MS,
  GUARD_STATE_KEY,
  GUARD_WINDOW_MS,
  InferenceGuard,
  applyRelease,
  decideReservation,
  initialGuardState,
  readGuardLimits,
  type GuardLimits,
  type GuardState,
} from '../inference-guard.js';

const LIMITS: GuardLimits = {
  sponsoredEnabled: false,
  hourlyBudget: 3,
  maxInFlight: 2,
  maxByokInFlight: 2,
};

const START = 1_000_000;

function mintSeq(): () => string {
  let n = 0;
  return () => `res-${++n}`;
}

describe('decideReservation', () => {
  it('always allows a non-billable provider and never counts it', () => {
    const state = initialGuardState(START);
    const decision = decideReservation(
      state,
      { billable: false, visitorCredential: false },
      LIMITS,
      START,
      mintSeq(),
    );

    expect(decision.allowed).toBe(true);
    expect(decision.reason).toBeUndefined();
    expect(decision.nextState).toBe(state);
    expect(decision.nextState.used).toBe(0);
    expect(decision.nextState.reservations).toHaveLength(0);
    expect(decision.inFlight).toBe(0);
  });

  it('does not charge a non-billable provider when the budget is exhausted', () => {
    const state: GuardState = { windowStartedAt: START, used: 99, reservations: [] };
    const decision = decideReservation(
      state,
      { billable: false, visitorCredential: false },
      LIMITS,
      START,
      mintSeq(),
    );

    expect(decision.allowed).toBe(true);
    expect(decision.nextState.reservations).toHaveLength(0);
  });

  it('allows a billable call that carries a visitor credential, and counts a slot but not budget', () => {
    const state = initialGuardState(START);
    const decision = decideReservation(
      state,
      { billable: true, visitorCredential: true },
      LIMITS,
      START,
      mintSeq(),
    );

    expect(decision.allowed).toBe(true);
    expect(decision.reason).toBeUndefined();
    expect(decision.nextState.used).toBe(0);
    expect(decision.nextState.reservations).toHaveLength(1);
    expect(decision.remaining).toBe(LIMITS.hourlyBudget);
    expect(decision.inFlight).toBe(1);
    expect(decision.reservationId).toBeDefined();
  });

  it('refuses a billable call without a visitor credential when sponsored inference is off', () => {
    const state = initialGuardState(START);
    const decision = decideReservation(
      state,
      { billable: true, visitorCredential: false },
      LIMITS,
      START,
      mintSeq(),
    );

    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe('sponsored-disabled');
    expect(decision.nextState).toBe(state);
    expect(decision.nextState.used).toBe(0);
    expect(decision.nextState.reservations).toHaveLength(0);
  });

  it('allows the same call when sponsored inference is on', () => {
    const state = initialGuardState(START);
    const decision = decideReservation(
      state,
      { billable: true, visitorCredential: false },
      { ...LIMITS, sponsoredEnabled: true },
      START,
      mintSeq(),
    );

    expect(decision.allowed).toBe(true);
    expect(decision.reason).toBeUndefined();
    expect(decision.nextState.used).toBe(1);
    expect(decision.nextState.reservations).toHaveLength(1);
    const entry = decision.nextState.reservations[0];
    expect(entry).toBeDefined();
    if (entry !== undefined) {
      expect(entry.sponsored).toBe(true);
      expect(entry.expiresAt).toBe(START + GUARD_LEASE_MS);
    }
  });

  it('reports the sponsorship gate before the budget', () => {
    const state: GuardState = { windowStartedAt: START, used: 99, reservations: [] };
    const decision = decideReservation(
      state,
      { billable: true, visitorCredential: false },
      LIMITS,
      START,
      mintSeq(),
    );

    expect(decision.reason).toBe('sponsored-disabled');
  });

  it('enforces the deployment hourly budget for sponsored calls', () => {
    const budgetOnly: GuardLimits = { ...LIMITS, maxInFlight: 100, sponsoredEnabled: true };
    let state = initialGuardState(START);
    for (let index = 0; index < LIMITS.hourlyBudget; index += 1) {
      const decision = decideReservation(
        state,
        { billable: true, visitorCredential: false },
        budgetOnly,
        START,
        mintSeq(),
      );
      expect(decision.allowed).toBe(true);
      state = decision.nextState;
    }

    expect(state.used).toBe(LIMITS.hourlyBudget);

    const refused = decideReservation(
      state,
      { billable: true, visitorCredential: false },
      budgetOnly,
      START,
      mintSeq(),
    );
    expect(refused.allowed).toBe(false);
    expect(refused.reason).toBe('deployment-budget');
    expect(refused.remaining).toBe(0);
    expect(refused.nextState.reservations).toHaveLength(state.reservations.length);
  });

  it('does not charge BYOK calls against the hourly budget', () => {
    const limits: GuardLimits = {
      ...LIMITS,
      sponsoredEnabled: false,
      maxInFlight: 100,
      maxByokInFlight: 100,
    };
    let state = initialGuardState(START);
    for (let i = 0; i < 5; i++) {
      const d = decideReservation(
        state,
        { billable: true, visitorCredential: true },
        limits,
        START,
        mintSeq(),
      );
      expect(d.allowed).toBe(true);
      state = d.nextState;
    }
    expect(state.used).toBe(0);
  });

  it('rolls the window over when the hour has elapsed', () => {
    const exhausted: GuardState = {
      windowStartedAt: START,
      used: LIMITS.hourlyBudget,
      reservations: [],
    };

    const refused = decideReservation(
      exhausted,
      { billable: true, visitorCredential: true },
      { ...LIMITS, sponsoredEnabled: true },
      START + GUARD_WINDOW_MS - 1,
      mintSeq(),
    );
    // visitor credential passes sponsored gate; budget exhausted for sponsored? sponsored false here (visitorCredential true => sponsored false), so budget not enforced. Use sponsored call instead.
    void refused;

    const sponsoredExhausted: GuardState = {
      windowStartedAt: START,
      used: LIMITS.hourlyBudget,
      reservations: [],
    };
    const refused2 = decideReservation(
      sponsoredExhausted,
      { billable: true, visitorCredential: false },
      { ...LIMITS, sponsoredEnabled: true },
      START + GUARD_WINDOW_MS - 1,
      mintSeq(),
    );
    expect(refused2.allowed).toBe(false);
    expect(refused2.reason).toBe('deployment-budget');

    const renewed = decideReservation(
      sponsoredExhausted,
      { billable: true, visitorCredential: false },
      { ...LIMITS, sponsoredEnabled: true },
      START + GUARD_WINDOW_MS,
      mintSeq(),
    );
    expect(renewed.allowed).toBe(true);
    expect(renewed.nextState.used).toBe(1);
    expect(renewed.nextState.windowStartedAt).toBe(START + GUARD_WINDOW_MS);
    expect(renewed.resetsAt).toBe(START + 2 * GUARD_WINDOW_MS);
  });

  it('enforces the in-flight cap', () => {
    const reservations = Array.from({ length: LIMITS.maxInFlight }, (_, i) => ({
      id: `r${i}`,
      reservedAt: START,
      expiresAt: START + GUARD_LEASE_MS,
      sponsored: false,
      visitorCredential: true,
    }));
    const state: GuardState = { windowStartedAt: START, used: 0, reservations };

    const refused = decideReservation(
      state,
      { billable: true, visitorCredential: true },
      LIMITS,
      START,
      mintSeq(),
    );
    expect(refused.allowed).toBe(false);
    expect(refused.reason).toBe('too-many-in-flight');
    expect(refused.inFlight).toBe(LIMITS.maxInFlight);
  });

  it('does not count a non-billable call against the in-flight cap', () => {
    const reservations = Array.from({ length: LIMITS.maxInFlight }, (_, i) => ({
      id: `r${i}`,
      reservedAt: START,
      expiresAt: START + GUARD_LEASE_MS,
      sponsored: false,
      visitorCredential: true,
    }));
    const state: GuardState = { windowStartedAt: START, used: 0, reservations };
    const decision = decideReservation(
      state,
      { billable: false, visitorCredential: false },
      LIMITS,
      START,
      mintSeq(),
    );

    expect(decision.allowed).toBe(true);
    expect(decision.nextState.reservations).toHaveLength(LIMITS.maxInFlight);
  });

  it('enforces BYOK in-flight cap separately', () => {
    const limits: GuardLimits = {
      ...LIMITS,
      maxInFlight: 100,
      maxByokInFlight: 1,
      sponsoredEnabled: true,
    };
    const reservations = [
      {
        id: 'r1',
        reservedAt: START,
        expiresAt: START + GUARD_LEASE_MS,
        sponsored: false,
        visitorCredential: true,
      },
    ];
    const state: GuardState = { windowStartedAt: START, used: 0, reservations };
    const refused = decideReservation(
      state,
      { billable: true, visitorCredential: true },
      limits,
      START,
      mintSeq(),
    );
    expect(refused.allowed).toBe(false);
    expect(refused.reason).toBe('too-many-in-flight');

    // sponsored call still allowed under global cap
    const allowed = decideReservation(
      state,
      { billable: true, visitorCredential: false },
      limits,
      START,
      mintSeq(),
    );
    expect(allowed.allowed).toBe(true);
  });

  it('sweeps expired reservations before concurrency check', () => {
    const reservations = [
      {
        id: 'expired',
        reservedAt: START,
        expiresAt: START + 1000,
        sponsored: false,
        visitorCredential: true,
      },
    ];
    const state: GuardState = { windowStartedAt: START, used: 0, reservations };
    const decision = decideReservation(
      state,
      { billable: true, visitorCredential: true },
      LIMITS,
      START + 2000,
      mintSeq(),
    );
    expect(decision.allowed).toBe(true);
    expect(decision.nextState.reservations).toHaveLength(1);
    expect(decision.nextState.reservations[0]?.id).not.toBe('expired');
  });

  it('refuses everything billable when the budget is zero (sponsored)', () => {
    const state = initialGuardState(START);
    const decision = decideReservation(
      state,
      { billable: true, visitorCredential: false },
      { ...LIMITS, sponsoredEnabled: true, hourlyBudget: 0 },
      START,
      mintSeq(),
    );

    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe('deployment-budget');
  });
});

describe('applyRelease', () => {
  it('gives the slot back and refunds pre-dispatch sponsored', () => {
    const entry = {
      id: 'r1',
      reservedAt: START,
      expiresAt: START + GUARD_LEASE_MS,
      sponsored: true,
      visitorCredential: false,
    };
    const state: GuardState = { windowStartedAt: START, used: 1, reservations: [entry] };
    const result = applyRelease(state, 'r1', 'pre-dispatch-failure', START);
    expect(result.released).toBe(true);
    expect(result.refunded).toBe(true);
    expect(result.state.used).toBe(0);
    expect(result.state.reservations).toHaveLength(0);
  });

  it('does not refund post-dispatch', () => {
    const entry = {
      id: 'r1',
      reservedAt: START,
      expiresAt: START + GUARD_LEASE_MS,
      sponsored: true,
      visitorCredential: false,
    };
    const state: GuardState = { windowStartedAt: START, used: 1, reservations: [entry] };
    const result = applyRelease(state, 'r1', 'post-dispatch', START);
    expect(result.released).toBe(true);
    expect(result.refunded).toBe(false);
    expect(result.state.used).toBe(1);
  });

  it('does not refund BYOK', () => {
    const entry = {
      id: 'r1',
      reservedAt: START,
      expiresAt: START + GUARD_LEASE_MS,
      sponsored: false,
      visitorCredential: true,
    };
    const state: GuardState = { windowStartedAt: START, used: 0, reservations: [entry] };
    const result = applyRelease(state, 'r1', 'pre-dispatch-failure', START);
    expect(result.released).toBe(true);
    expect(result.refunded).toBe(false);
  });

  it('is idempotent by id', () => {
    const entry = {
      id: 'r1',
      reservedAt: START,
      expiresAt: START + GUARD_LEASE_MS,
      sponsored: true,
      visitorCredential: false,
    };
    const state: GuardState = { windowStartedAt: START, used: 1, reservations: [entry] };
    const first = applyRelease(state, 'r1', 'pre-dispatch-failure', START);
    expect(first.released).toBe(true);
    const second = applyRelease(first.state, 'r1', 'pre-dispatch-failure', START);
    expect(second.released).toBe(false);
    expect(second.state).toEqual(first.state);
  });

  it('unknown id is no-op', () => {
    const state: GuardState = { windowStartedAt: START, used: 1, reservations: [] };
    const result = applyRelease(state, 'nope', 'post-dispatch', START);
    expect(result.released).toBe(false);
    expect(result.state).toBe(state);
  });

  it('expired entry is swept with no refund', () => {
    const entry = {
      id: 'r1',
      reservedAt: START,
      expiresAt: START + 1000,
      sponsored: true,
      visitorCredential: false,
    };
    const state: GuardState = { windowStartedAt: START, used: 1, reservations: [entry] };
    const result = applyRelease(state, 'r1', 'pre-dispatch-failure', START + 2000);
    expect(result.released).toBe(false);
    expect(result.refunded).toBe(false);
    expect(result.state.reservations).toHaveLength(0);
    expect(result.state.used).toBe(1);
  });

  it('never goes below zero on refund', () => {
    const entry = {
      id: 'r1',
      reservedAt: START,
      expiresAt: START + GUARD_LEASE_MS,
      sponsored: true,
      visitorCredential: false,
    };
    const state: GuardState = { windowStartedAt: START, used: 0, reservations: [entry] };
    const result = applyRelease(state, 'r1', 'pre-dispatch-failure', START);
    expect(result.state.used).toBe(0);
  });
});

describe('readGuardLimits', () => {
  it('defaults', () => {
    const limits = readGuardLimits({});
    expect(limits.sponsoredEnabled).toBe(DEFAULT_SPONSORED_INFERENCE_ENABLED);
    expect(limits.hourlyBudget).toBe(DEFAULT_INFERENCE_HOURLY_BUDGET);
    expect(limits.maxInFlight).toBe(DEFAULT_MAX_INFLIGHT_PROVIDER_CALLS);
    expect(limits.maxByokInFlight).toBe(DEFAULT_MAX_BYOK_INFLIGHT_PROVIDER_CALLS);
  });

  it('reads config', () => {
    const limits = readGuardLimits({
      SPONSORED_INFERENCE_ENABLED: 'true',
      INFERENCE_HOURLY_BUDGET: '17',
      GLOBAL_MAX_INFLIGHT_PROVIDER_CALLS: '5',
      GLOBAL_MAX_BYOK_INFLIGHT_PROVIDER_CALLS: '9',
    });
    expect(limits.sponsoredEnabled).toBe(true);
    expect(limits.hourlyBudget).toBe(17);
    expect(limits.maxInFlight).toBe(5);
    expect(limits.maxByokInFlight).toBe(9);
  });

  it('falls back when nonsense', () => {
    const limits = readGuardLimits({
      SPONSORED_INFERENCE_ENABLED: 'perhaps',
      INFERENCE_HOURLY_BUDGET: 'lots',
      GLOBAL_MAX_INFLIGHT_PROVIDER_CALLS: '0',
      GLOBAL_MAX_BYOK_INFLIGHT_PROVIDER_CALLS: '0',
    });
    expect(limits.sponsoredEnabled).toBe(false);
    expect(limits.hourlyBudget).toBe(DEFAULT_INFERENCE_HOURLY_BUDGET);
    expect(limits.maxInFlight).toBe(DEFAULT_MAX_INFLIGHT_PROVIDER_CALLS);
    expect(limits.maxByokInFlight).toBe(DEFAULT_MAX_BYOK_INFLIGHT_PROVIDER_CALLS);
  });
});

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

describe('the guard Durable Object', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('allows a sponsored billable call and counts it once', async () => {
    const { guard, storage } = guardOver({ SPONSORED_INFERENCE_ENABLED: 'true' });

    const response = await guard.fetch(
      internal('/reserve', {
        sessionId: 'session-1',
        billable: true,
        visitorCredential: false,
        requestId: 'request-1',
      }),
    );
    expect(response.status).toBe(200);

    const body = await response.json<Record<string, unknown>>();
    expect(body.allowed).toBe(true);
    expect(typeof body.reservationId).toBe('string');
    expect(body.remaining).toBe(DEFAULT_INFERENCE_HOURLY_BUDGET - 1);
    expect(body.inFlight).toBe(1);
    expect(typeof body.resetsAt).toBe('number');

    const state = await storage.get(GUARD_STATE_KEY);
    expect(state?.used).toBe(1);
    expect(state?.reservations).toHaveLength(1);
  });

  it('refuses an unsponsored billable call and writes nothing', async () => {
    const { guard, storage } = guardOver({});

    const response = await guard.fetch(
      internal('/reserve', {
        sessionId: 'session-1',
        billable: true,
        visitorCredential: false,
        requestId: 'request-1',
      }),
    );

    const body = await response.json<Record<string, unknown>>();
    expect(body.allowed).toBe(false);
    expect(body.reason).toBe('sponsored-disabled');
    expect(await storage.get(GUARD_STATE_KEY)).toBeUndefined();
  });

  it('releases by reservation id and is idempotent', async () => {
    const { guard } = guardOver({ SPONSORED_INFERENCE_ENABLED: 'true' });

    const res = await guard.fetch(
      internal('/reserve', {
        sessionId: 'session-1',
        billable: true,
        visitorCredential: false,
        requestId: 'request-1',
      }),
    );
    const rbody = await res.json<Record<string, unknown>>();
    const rid = rbody.reservationId as string;

    const released = await guard.fetch(
      internal('/release', { reservationId: rid, outcome: 'post-dispatch' }),
    );
    expect(released.status).toBe(200);
    const body = await released.json<Record<string, unknown>>();
    expect(body.released).toBe(true);
    expect(body.inFlight).toBe(0);

    const dup = await guard.fetch(
      internal('/release', { reservationId: rid, outcome: 'post-dispatch' }),
    );
    const dbody = await dup.json<Record<string, unknown>>();
    expect(dbody.released).toBe(false);
  });

  it('refunds on pre-dispatch-failure', async () => {
    const { guard, storage } = guardOver({ SPONSORED_INFERENCE_ENABLED: 'true' });

    const res = await guard.fetch(
      internal('/reserve', {
        sessionId: 'session-1',
        billable: true,
        visitorCredential: false,
        requestId: 'request-1',
      }),
    );
    const rid = (await res.json<Record<string, unknown>>()).reservationId as string;

    const released = await guard.fetch(
      internal('/release', { reservationId: rid, outcome: 'pre-dispatch-failure' }),
    );
    const body = await released.json<Record<string, unknown>>();
    expect(body.refunded).toBe(true);
    expect((await storage.get(GUARD_STATE_KEY))?.used).toBe(0);
  });

  it('unknown release is no-op', async () => {
    const { guard } = guardOver({ SPONSORED_INFERENCE_ENABLED: 'true' });
    const released = await guard.fetch(
      internal('/release', { reservationId: 'nope', outcome: 'post-dispatch' }),
    );
    const body = await released.json<Record<string, unknown>>();
    expect(body.released).toBe(false);
  });

  it('never lets a release drive the counter below zero', async () => {
    const { guard } = guardOver({});
    const released = await guard.fetch(
      internal('/release', { reservationId: 'nope', outcome: 'post-dispatch' }),
    );
    const body = await released.json<Record<string, unknown>>();
    expect(body.inFlight).toBe(0);
  });

  it('refuses a reservation that is not a well-formed request', async () => {
    const { guard } = guardOver({});
    const malformed = await guard.fetch(internal('/reserve', 'not json at all'));
    expect(malformed.status).toBe(400);

    const wrongMethod = await guard.fetch(
      new Request('https://inference-guard.internal/reserve', { method: 'GET' }),
    );
    expect(wrongMethod.status).toBe(405);

    const unknown = await guard.fetch(internal('/nowhere', { sessionId: 'session-1' }));
    expect(unknown.status).toBe(404);

    const badRelease = await guard.fetch(internal('/release', { sessionId: 'session-1' }));
    expect(badRelease.status).toBe(400);
  });

  it('logs the decision without the session identifier', async () => {
    const lines: string[] = [];
    vi.spyOn(console, 'info').mockImplementation((line: unknown) => {
      lines.push(String(line));
    });

    const { guard } = guardOver({});
    await guard.fetch(
      internal('/reserve', {
        sessionId: 'session-secret-value',
        billable: true,
        visitorCredential: false,
        requestId: 'request-1',
      }),
    );

    expect(lines.length).toBe(1);
    expect(lines[0]).not.toContain('session-secret-value');
    const logged = JSON.parse(lines[0] ?? '{}') as Record<string, unknown>;
    expect(logged.event).toBe('error');
    expect(logged.outcome).toBe('denied');
    expect(logged.errorCode).toBe('sponsored-disabled');
    expect(logged.requestId).toBe('request-1');
    expect(String(logged.detail)).toContain('inFlight=0');
  });

  it('stores gameId on reservation entry', async () => {
    const { guard, storage } = guardOver({ SPONSORED_INFERENCE_ENABLED: 'true' });
    await guard.fetch(
      internal('/reserve', {
        sessionId: 'session-1',
        billable: true,
        visitorCredential: false,
        requestId: 'request-1',
        gameId: 'game-1',
      }),
    );
    const state = await storage.get(GUARD_STATE_KEY);
    expect(state?.reservations[0]?.gameId).toBe('game-1');
  });
});
