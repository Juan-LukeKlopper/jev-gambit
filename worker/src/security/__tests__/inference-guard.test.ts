/**
 * The deployment-wide inference guard.
 *
 * The policy is a pure function, so most of what matters is tested without
 * a runtime: what is allowed, what is refused, what is counted, and what the
 * counters look like afterwards. The mechanism around it — the Durable
 * Object's two endpoints, the atomicity of the counter and the shape of the
 * log line — is tested against a small in-memory stand-in for Durable Object
 * storage.
 *
 * The finding this guards against is specific: `POST /api/game` is
 * unauthenticated, it calls the provider during creation when the human
 * plays Black, and the budget it consults lives in the game, so creating a
 * new game resets it. Five unauthenticated creates therefore produced five
 * billable provider calls.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { WorkerEnv } from '../../env.js';
import {
  DEFAULT_INFERENCE_HOURLY_BUDGET,
  DEFAULT_MAX_INFLIGHT_PROVIDER_CALLS,
  DEFAULT_SPONSORED_INFERENCE_ENABLED,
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

/** The limits used by most of the tests. */
const LIMITS: GuardLimits = {
  sponsoredEnabled: false,
  hourlyBudget: 3,
  maxInFlight: 2,
};

const START = 1_000_000;

describe('decideReservation', () => {
  it('always allows a non-billable provider and never counts it', () => {
    const state = initialGuardState(START);
    const decision = decideReservation(
      state,
      { billable: false, visitorCredential: false },
      LIMITS,
      START,
    );

    expect(decision.allowed).toBe(true);
    expect(decision.reason).toBeUndefined();
    expect(decision.nextState).toBe(state);
    expect(decision.nextState.used).toBe(0);
    expect(decision.nextState.inFlight).toBe(0);
  });

  it('does not charge a non-billable provider when the budget is exhausted', () => {
    const state: GuardState = { windowStartedAt: START, used: 99, inFlight: 99 };
    const decision = decideReservation(
      state,
      { billable: false, visitorCredential: false },
      LIMITS,
      START,
    );

    expect(decision.allowed).toBe(true);
    expect(decision.nextState).toBe(state);
  });

  it('allows a billable call that carries a visitor credential, and counts it', () => {
    const state = initialGuardState(START);
    const decision = decideReservation(
      state,
      { billable: true, visitorCredential: true },
      LIMITS,
      START,
    );

    expect(decision.allowed).toBe(true);
    expect(decision.reason).toBeUndefined();
    expect(decision.nextState.used).toBe(1);
    expect(decision.nextState.inFlight).toBe(1);
    expect(decision.remaining).toBe(LIMITS.hourlyBudget - 1);
    expect(decision.inFlight).toBe(1);
  });

  it('refuses a billable call without a visitor credential when sponsored inference is off', () => {
    const state = initialGuardState(START);
    const decision = decideReservation(
      state,
      { billable: true, visitorCredential: false },
      LIMITS,
      START,
    );

    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe('sponsored-disabled');
    // Nothing is charged and nothing is counted.
    expect(decision.nextState).toBe(state);
    expect(decision.nextState.used).toBe(0);
    expect(decision.nextState.inFlight).toBe(0);
  });

  it('allows the same call when sponsored inference is on', () => {
    const state = initialGuardState(START);
    const decision = decideReservation(
      state,
      { billable: true, visitorCredential: false },
      { ...LIMITS, sponsoredEnabled: true },
      START,
    );

    expect(decision.allowed).toBe(true);
    expect(decision.reason).toBeUndefined();
    expect(decision.nextState.used).toBe(1);
    expect(decision.nextState.inFlight).toBe(1);
  });

  it('reports the sponsorship gate before the budget', () => {
    const state: GuardState = { windowStartedAt: START, used: 99, inFlight: 0 };
    const decision = decideReservation(
      state,
      { billable: true, visitorCredential: false },
      LIMITS,
      START,
    );

    expect(decision.reason).toBe('sponsored-disabled');
  });

  it('enforces the deployment hourly budget across every game at once', () => {
    // The concurrency cap is raised so that this test is about the budget:
    // the reservations here are never released.
    const budgetOnly: GuardLimits = { ...LIMITS, maxInFlight: 100 };
    let state = initialGuardState(START);
    for (let index = 0; index < LIMITS.hourlyBudget; index += 1) {
      const decision = decideReservation(
        state,
        { billable: true, visitorCredential: true },
        budgetOnly,
        START,
      );
      expect(decision.allowed).toBe(true);
      state = decision.nextState;
    }

    expect(state.used).toBe(LIMITS.hourlyBudget);

    const refused = decideReservation(
      state,
      { billable: true, visitorCredential: true },
      budgetOnly,
      START,
    );
    expect(refused.allowed).toBe(false);
    expect(refused.reason).toBe('deployment-budget');
    expect(refused.remaining).toBe(0);
    // A refusal charges nothing.
    expect(refused.nextState).toBe(state);
  });

  it('rolls the window over when the hour has elapsed', () => {
    const exhausted: GuardState = {
      windowStartedAt: START,
      used: LIMITS.hourlyBudget,
      inFlight: 0,
    };

    const refused = decideReservation(
      exhausted,
      { billable: true, visitorCredential: true },
      LIMITS,
      START + GUARD_WINDOW_MS - 1,
    );
    expect(refused.allowed).toBe(false);
    expect(refused.reason).toBe('deployment-budget');

    const renewed = decideReservation(
      exhausted,
      { billable: true, visitorCredential: true },
      LIMITS,
      START + GUARD_WINDOW_MS,
    );
    expect(renewed.allowed).toBe(true);
    expect(renewed.nextState.used).toBe(1);
    expect(renewed.nextState.windowStartedAt).toBe(START + GUARD_WINDOW_MS);
    expect(renewed.resetsAt).toBe(START + 2 * GUARD_WINDOW_MS);
  });

  it('enforces the in-flight cap', () => {
    const state: GuardState = { windowStartedAt: START, used: 0, inFlight: LIMITS.maxInFlight };

    const refused = decideReservation(
      state,
      { billable: true, visitorCredential: true },
      LIMITS,
      START,
    );
    expect(refused.allowed).toBe(false);
    expect(refused.reason).toBe('too-many-in-flight');
    expect(refused.inFlight).toBe(LIMITS.maxInFlight);
    expect(refused.nextState).toBe(state);
  });

  it('does not count a non-billable call against the in-flight cap', () => {
    const state: GuardState = { windowStartedAt: START, used: 0, inFlight: LIMITS.maxInFlight };
    const decision = decideReservation(
      state,
      { billable: false, visitorCredential: false },
      LIMITS,
      START,
    );

    expect(decision.allowed).toBe(true);
    expect(decision.nextState.inFlight).toBe(LIMITS.maxInFlight);
  });

  it('refuses everything billable when the budget is zero', () => {
    const state = initialGuardState(START);
    const decision = decideReservation(
      state,
      { billable: true, visitorCredential: true },
      { ...LIMITS, hourlyBudget: 0 },
      START,
    );

    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe('deployment-budget');
  });
});

describe('applyRelease', () => {
  it('gives the slot back', () => {
    const state: GuardState = { windowStartedAt: START, used: 2, inFlight: 2 };
    expect(applyRelease(state).inFlight).toBe(1);
  });

  it('never goes below zero', () => {
    const state: GuardState = { windowStartedAt: START, used: 2, inFlight: 0 };
    expect(applyRelease(state).inFlight).toBe(0);
    expect(applyRelease(state).inFlight).toBe(0);
  });
});

describe('readGuardLimits', () => {
  it('defaults to refusing to spend the deployment money', () => {
    const limits = readGuardLimits({});
    expect(limits.sponsoredEnabled).toBe(DEFAULT_SPONSORED_INFERENCE_ENABLED);
    expect(limits.sponsoredEnabled).toBe(false);
    expect(limits.hourlyBudget).toBe(DEFAULT_INFERENCE_HOURLY_BUDGET);
    expect(limits.maxInFlight).toBe(DEFAULT_MAX_INFLIGHT_PROVIDER_CALLS);
  });

  it('reads the deployment configuration', () => {
    const limits = readGuardLimits({
      SPONSORED_INFERENCE_ENABLED: 'true',
      INFERENCE_HOURLY_BUDGET: '17',
      GLOBAL_MAX_INFLIGHT_PROVIDER_CALLS: '5',
    });
    expect(limits.sponsoredEnabled).toBe(true);
    expect(limits.hourlyBudget).toBe(17);
    expect(limits.maxInFlight).toBe(5);
  });

  it('falls back when the configuration is nonsense', () => {
    const limits = readGuardLimits({
      SPONSORED_INFERENCE_ENABLED: 'perhaps',
      INFERENCE_HOURLY_BUDGET: 'lots',
      GLOBAL_MAX_INFLIGHT_PROVIDER_CALLS: '0',
    });
    expect(limits.sponsoredEnabled).toBe(false);
    expect(limits.hourlyBudget).toBe(DEFAULT_INFERENCE_HOURLY_BUDGET);
    expect(limits.maxInFlight).toBe(DEFAULT_MAX_INFLIGHT_PROVIDER_CALLS);
  });
});

/** An in-memory stand-in for Durable Object storage. */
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

/** Builds a guard over an in-memory store. */
function guardOver(env: WorkerEnv): { guard: InferenceGuard; storage: FakeStorage } {
  const storage = new FakeStorage();
  const ctx = { storage } as unknown as DurableObjectState;
  return { guard: new InferenceGuard(ctx, env), storage };
}

/** Builds a request to one of the guard's internal endpoints. */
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
    expect(body.remaining).toBe(DEFAULT_INFERENCE_HOURLY_BUDGET - 1);
    expect(body.inFlight).toBe(1);
    expect(typeof body.resetsAt).toBe('number');
    expect(body.reason).toBeUndefined();

    const state = await storage.get(GUARD_STATE_KEY);
    expect(state?.used).toBe(1);
    expect(state?.inFlight).toBe(1);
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

  it('gives the concurrency slot back on release', async () => {
    const { guard, storage } = guardOver({ SPONSORED_INFERENCE_ENABLED: 'true' });

    await guard.fetch(
      internal('/reserve', {
        sessionId: 'session-1',
        billable: true,
        visitorCredential: false,
        requestId: 'request-1',
      }),
    );
    expect((await storage.get(GUARD_STATE_KEY))?.inFlight).toBe(1);

    const released = await guard.fetch(internal('/release', { sessionId: 'session-1' }));
    expect(released.status).toBe(200);
    const body = await released.json<Record<string, unknown>>();
    expect(body.allowed).toBe(true);
    expect(body.inFlight).toBe(0);
    expect((await storage.get(GUARD_STATE_KEY))?.inFlight).toBe(0);
  });

  it('never lets a release drive the counter below zero', async () => {
    const { guard } = guardOver({});
    const released = await guard.fetch(internal('/release', { sessionId: 'session-1' }));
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
});
