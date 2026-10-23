import { describe, expect, it } from 'vitest';

import type { DurableObjectState } from '@cloudflare/workers-types';

import {
  CREATE_GAME_LIMITER_STATE_KEY,
  CreateGameLimiter,
  DEFAULT_CREATE_GAME_ACTIVE_CAP_GLOBAL,
  DEFAULT_CREATE_GAME_ACTIVE_CAP_PER_VISITOR,
  DEFAULT_CREATE_GAME_ACTIVE_TTL_HOURS,
  DEFAULT_CREATE_GAME_RATE_GLOBAL,
  DEFAULT_CREATE_GAME_RATE_PER_VISITOR,
  DEFAULT_CREATE_GAME_RATE_WINDOW_SECONDS,
  decideCreateGameAdmission,
  initialCreateGameLimiterState,
  mintVisitorId,
  readCreateGameLimiterLimits,
  sweepExpiredActiveGames,
  sweepExpiredVisitors,
  type CreateGameLimiterLimits,
  type CreateGameLimiterState,
} from '../create-game-limiter.js';

const START = 1_700_000_000_000;

const LIMITS: CreateGameLimiterLimits = {
  windowMs: 600_000,
  perVisitorRequests: 3,
  globalRequests: 5,
  perVisitorActive: 10,
  globalActive: 100,
  activeTtlMs: 60_000,
};

/** The limits, with one field replaced. */
function limits(overrides: Partial<CreateGameLimiterLimits>): CreateGameLimiterLimits {
  return { ...LIMITS, ...overrides };
}

/** Admits one request and returns the outcome. */
function admit(
  state: CreateGameLimiterState,
  visitorId: string,
  gameId: string,
  over: Partial<CreateGameLimiterLimits> = {},
  now = START,
): ReturnType<typeof decideCreateGameAdmission> {
  return decideCreateGameAdmission(state, visitorId, gameId, limits(over), now);
}

// ── The identity model ──────────────────────────────────────────────────────

describe('create-game admission identity', () => {
  it('does not share a bucket between two visitors', () => {
    const first = admit(initialCreateGameLimiterState(START), 'visitor-a', 'game-a');
    expect(first.allowed).toBe(true);

    // A different visitor is not charged to the first visitor's bucket.
    const second = admit(first.nextState, 'visitor-b', 'game-b');
    expect(second.allowed).toBe(true);
    expect(second.reason).toBeUndefined();

    // Each visitor has exactly one request against it.
    expect(second.nextState.visitors['visitor-a']?.requests).toBe(1);
    expect(second.nextState.visitors['visitor-b']?.requests).toBe(1);
  });

  it('gives every minted id its own bucket', () => {
    const first = mintVisitorId();
    const second = mintVisitorId();
    expect(first).not.toBe(second);
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
  });

  it('refuses a visitor that exceeds the per-visitor rate, and only that visitor', () => {
    let state = initialCreateGameLimiterState(START);
    state = admit(state, 'visitor-a', 'game-1').nextState;
    state = admit(state, 'visitor-a', 'game-2').nextState;
    state = admit(state, 'visitor-a', 'game-3').nextState;

    const refused = admit(state, 'visitor-a', 'game-4');
    expect(refused.allowed).toBe(false);
    expect(refused.reason).toBe('per-visitor-rate');

    // Another visitor is untouched by the refusal.
    const other = admit(refused.nextState, 'visitor-b', 'game-5');
    expect(other.allowed).toBe(true);
  });

  it('refuses a visitor that exceeds the per-visitor active cap, and only that visitor', () => {
    const tight = { perVisitorActive: 2 };
    let state = initialCreateGameLimiterState(START);
    state = admit(state, 'visitor-a', 'game-1', tight).nextState;
    state = admit(state, 'visitor-a', 'game-2', tight).nextState;

    const refused = admit(state, 'visitor-a', 'game-3', tight);
    expect(refused.allowed).toBe(false);
    expect(refused.reason).toBe('per-visitor-active-cap');

    // The other visitor still has its own slots.
    const other = admit(refused.nextState, 'visitor-b', 'game-3', tight);
    expect(other.allowed).toBe(true);
  });
});

// ── The global bounds ───────────────────────────────────────────────────────

describe('create-game global bounds', () => {
  it('refuses every visitor once the global rate cap is reached', () => {
    let state = initialCreateGameLimiterState(START);
    for (let index = 0; index < 5; index += 1) {
      state = admit(state, `visitor-${index}`, `game-${index}`).nextState;
    }

    const refused = admit(state, 'visitor-new', 'game-new');
    expect(refused.allowed).toBe(false);
    expect(refused.reason).toBe('global-rate');
  });

  it('refuses every visitor once the global active cap is reached', () => {
    let state = initialCreateGameLimiterState(START);
    // The other bounds are wide enough that only the global active cap can
    // fire here.
    const wide = { perVisitorActive: 100, perVisitorRequests: 100, globalActive: 4 };
    for (let index = 0; index < 4; index += 1) {
      state = admit(state, `visitor-${index}`, `game-${index}`, wide).nextState;
    }

    const refused = admit(state, 'visitor-new', 'game-new', wide);
    expect(refused.allowed).toBe(false);
    expect(refused.reason).toBe('global-active-cap');
  });

  it('resets the global window when it has passed', () => {
    let state = initialCreateGameLimiterState(START);
    for (let index = 0; index < 5; index += 1) {
      state = admit(state, `visitor-${index}`, `game-${index}`).nextState;
    }
    expect(admit(state, 'visitor-new', 'game-new').allowed).toBe(false);

    // A whole window later, the deployment is allowed again.
    const later = START + LIMITS.windowMs + 1;
    const afterWindow = admit(state, 'visitor-new', 'game-new', {}, later);
    expect(afterWindow.allowed).toBe(true);
  });
});

// ── The sweep ───────────────────────────────────────────────────────────────

describe('create-game sweeps', () => {
  it('frees the slot of a game whose TTL has passed', () => {
    const tight = { perVisitorActive: 2 };
    let state = initialCreateGameLimiterState(START);
    state = admit(state, 'visitor-a', 'game-1', tight).nextState;
    state = admit(state, 'visitor-a', 'game-2', tight).nextState;

    const refused = admit(state, 'visitor-a', 'game-3', tight);
    expect(refused.reason).toBe('per-visitor-active-cap');

    // One TTL later the abandoned games are swept and the visitor may play
    // again.
    const later = START + LIMITS.activeTtlMs + 1;
    const afterTtl = admit(state, 'visitor-a', 'game-3', tight, later);
    expect(afterTtl.allowed).toBe(true);
    expect(Object.keys(afterTtl.nextState.activeGames)).toEqual(['game-3']);
  });

  it('drops expired games from the state', () => {
    const state: CreateGameLimiterState = {
      windowStartedAt: START,
      globalRequests: 1,
      visitors: {},
      activeGames: {
        live: { visitorId: 'visitor-a', expiresAt: START + 10_000 },
        dead: { visitorId: 'visitor-a', expiresAt: START - 1 },
      },
    };

    const swept = sweepExpiredActiveGames(state, START);
    expect(Object.keys(swept.activeGames)).toEqual(['live']);
    // Nothing changed: the same object is returned.
    expect(sweepExpiredActiveGames(swept, START)).toBe(swept);
  });

  it('drops visitors whose window has passed, so the map cannot grow for ever', () => {
    const state: CreateGameLimiterState = {
      windowStartedAt: START,
      globalRequests: 1,
      visitors: {
        live: { windowStartedAt: START, requests: 2 },
        dead: { windowStartedAt: START - LIMITS.windowMs - 1, requests: 3 },
      },
      activeGames: {},
    };

    const swept = sweepExpiredVisitors(state, START, LIMITS.windowMs);
    expect(Object.keys(swept.visitors)).toEqual(['live']);
  });

  it('prunes expired visitors during an admission decision', () => {
    let state = initialCreateGameLimiterState(START);
    state = admit(state, 'visitor-a', 'game-1').nextState;
    state = admit(state, 'visitor-b', 'game-2').nextState;
    expect(Object.keys(state.visitors)).toHaveLength(2);

    // A whole window later, the stale entries are gone.
    const later = START + LIMITS.windowMs + 1;
    const swept = admit(state, 'visitor-c', 'game-3', {}, later);
    expect(Object.keys(swept.nextState.visitors)).toEqual(['visitor-c']);
  });

  it('does not count a request that was refused', () => {
    const state = initialCreateGameLimiterState(START);
    const refused = admit(state, 'visitor-a', 'game-1', { globalRequests: 0 });
    expect(refused.allowed).toBe(false);
    expect(refused.nextState.globalRequests).toBe(0);
    expect(Object.keys(refused.nextState.visitors)).toHaveLength(0);
    expect(Object.keys(refused.nextState.activeGames)).toHaveLength(0);
  });
});

// ── The limits ──────────────────────────────────────────────────────────────

describe('create-game limits', () => {
  it('reads the defaults when nothing is configured', () => {
    const limits = readCreateGameLimiterLimits({});
    expect(limits.perVisitorRequests).toBe(DEFAULT_CREATE_GAME_RATE_PER_VISITOR);
    expect(limits.globalRequests).toBe(DEFAULT_CREATE_GAME_RATE_GLOBAL);
    expect(limits.perVisitorActive).toBe(DEFAULT_CREATE_GAME_ACTIVE_CAP_PER_VISITOR);
    expect(limits.globalActive).toBe(DEFAULT_CREATE_GAME_ACTIVE_CAP_GLOBAL);
    expect(limits.windowMs).toBe(DEFAULT_CREATE_GAME_RATE_WINDOW_SECONDS * 1000);
    expect(limits.activeTtlMs).toBe(DEFAULT_CREATE_GAME_ACTIVE_TTL_HOURS * 60 * 60 * 1000);
  });

  it('ignores an out-of-range value and keeps the default', () => {
    const limits = readCreateGameLimiterLimits({
      CREATE_GAME_RATE_LIMIT_PER_VISITOR: '0',
      CREATE_GAME_RATE_LIMIT_GLOBAL: 'not a number',
      CREATE_GAME_ACTIVE_CAP_PER_VISITOR: '-5',
    });
    expect(limits.perVisitorRequests).toBe(DEFAULT_CREATE_GAME_RATE_PER_VISITOR);
    expect(limits.globalRequests).toBe(DEFAULT_CREATE_GAME_RATE_GLOBAL);
    expect(limits.perVisitorActive).toBe(DEFAULT_CREATE_GAME_ACTIVE_CAP_PER_VISITOR);
  });
});

// ── The Durable Object ──────────────────────────────────────────────────────

/** A minimal in-memory stand-in for the Durable Object's storage. */
interface FakeStorage {
  readonly data: Map<string, unknown>;
  alarm: number | null;
}

function fakeDurableObject(seed?: CreateGameLimiterState): {
  readonly ctx: DurableObjectState;
  readonly storage: FakeStorage;
} {
  const store: FakeStorage = { data: new Map(), alarm: null };
  if (seed !== undefined) store.data.set(CREATE_GAME_LIMITER_STATE_KEY, seed);

  const get = <T>(key: string): Promise<T | undefined> =>
    Promise.resolve(store.data.get(key) as T | undefined);
  const put = (key: string, value: unknown): Promise<void> => {
    store.data.set(key, value);
    return Promise.resolve();
  };

  const storage = {
    get,
    put,
    transaction: <T>(body: (txn: { get: typeof get; put: typeof put }) => Promise<T>): Promise<T> =>
      body({ get, put }),
    getAlarm: (): Promise<number | null> => Promise.resolve(store.alarm),
    setAlarm: (scheduledTime: number): Promise<void> => {
      store.alarm = scheduledTime;
      return Promise.resolve();
    },
    deleteAlarm: (): Promise<void> => {
      store.alarm = null;
      return Promise.resolve();
    },
  };

  return { ctx: { storage } as unknown as DurableObjectState, storage: store };
}

function admitRequest(visitorId: string, gameId: string): Request {
  return new Request('https://create-game-limiter.internal/admit', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ visitorId, gameId }),
  });
}

describe('the create-game limiter Durable Object', () => {
  it('admits a request and schedules the TTL sweep', async () => {
    const { ctx, storage } = fakeDurableObject();
    const limiter = new CreateGameLimiter(ctx, {});

    const response = await limiter.fetch(admitRequest('visitor-a', 'game-a'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ allowed: true });

    // The alarm is scheduled for the game's expiry.
    expect(storage.alarm).not.toBeNull();
    expect(storage.alarm).toBeGreaterThan(Date.now());
  });

  it('refuses a malformed request', async () => {
    const { ctx } = fakeDurableObject();
    const limiter = new CreateGameLimiter(ctx, {});

    const response = await limiter.fetch(
      new Request('https://create-game-limiter.internal/admit', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ visitorId: '', gameId: 'game-a' }),
      }),
    );
    expect(response.status).toBe(400);
  });

  it('releases a slot when the game is released', async () => {
    const { ctx, storage } = fakeDurableObject();
    const limiter = new CreateGameLimiter(ctx, {});
    await limiter.fetch(admitRequest('visitor-a', 'game-a'));

    const released = await limiter.fetch(
      new Request('https://create-game-limiter.internal/release', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ gameId: 'game-a' }),
      }),
    );
    expect(await released.json()).toEqual({ released: true });

    const state = storage.data.get(CREATE_GAME_LIMITER_STATE_KEY) as CreateGameLimiterState;
    expect(Object.keys(state.activeGames)).toHaveLength(0);
    // With no active game left there is nothing to sweep.
    expect(storage.alarm).toBeNull();
  });

  it('sweeps expired games on the alarm', async () => {
    const expired: CreateGameLimiterState = {
      windowStartedAt: Date.now() - 10_000,
      globalRequests: 1,
      visitors: {},
      activeGames: {
        'game-dead': { visitorId: 'visitor-a', expiresAt: Date.now() - 1 },
        'game-live': { visitorId: 'visitor-a', expiresAt: Date.now() + 60_000 },
      },
    };
    const { ctx, storage } = fakeDurableObject(expired);
    const limiter = new CreateGameLimiter(ctx, {});

    await limiter.alarm();

    const state = storage.data.get(CREATE_GAME_LIMITER_STATE_KEY) as CreateGameLimiterState;
    expect(Object.keys(state.activeGames)).toEqual(['game-live']);
    // The next sweep is scheduled for the surviving game's expiry.
    expect(storage.alarm).toBeGreaterThan(Date.now());
  });

  it('drops the alarm when the last game is released', async () => {
    const { ctx, storage } = fakeDurableObject();
    const limiter = new CreateGameLimiter(ctx, {});
    await limiter.fetch(admitRequest('visitor-a', 'game-a'));
    expect(storage.alarm).not.toBeNull();

    await limiter.fetch(
      new Request('https://create-game-limiter.internal/release', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ gameId: 'game-a' }),
      }),
    );
    expect(storage.alarm).toBeNull();
  });
});
