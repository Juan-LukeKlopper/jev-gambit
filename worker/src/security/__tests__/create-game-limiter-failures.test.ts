/**
 * The failure paths of the create-game limiter.
 *
 * The limiter is **fail-open**: an unreachable Durable Object, a missing
 * binding or an unusable answer must never take the product down, because a
 * game-creation request that cannot be bounded must still be allowed. These
 * tests pin that behaviour from both sides — the fail-open paths and the
 * paths that genuinely refuse.
 *
 * The Durable Object itself is a second layer: it refuses a malformed
 * request, a request with the wrong method and a request for a route it does
 * not have, and it releases a slot only when the game was really active.
 */

import { describe, expect, it } from 'vitest';

import type { DurableObjectState as CloudflareDurableObjectState } from '@cloudflare/workers-types';

import type { WorkerEnv } from '../../env.js';
import {
  admitCreateGame,
  CREATE_GAME_LIMITER_STATE_KEY,
  CreateGameLimiter,
  releaseCreateGame,
  type CreateGameLimiterState,
} from '../create-game-limiter.js';

// ── A stand-in for the Durable Object's storage ─────────────────────────────

interface FakeStorage {
  readonly data: Map<string, unknown>;
  alarm: number | null;
  puts: number;
}

function fakeDurableObject(seed?: CreateGameLimiterState): {
  readonly ctx: CloudflareDurableObjectState;
  readonly storage: FakeStorage;
} {
  const store: FakeStorage = { data: new Map(), alarm: null, puts: 0 };
  if (seed !== undefined) store.data.set(CREATE_GAME_LIMITER_STATE_KEY, seed);

  const get = <T>(key: string): Promise<T | undefined> =>
    Promise.resolve(store.data.get(key) as T | undefined);
  const put = (key: string, value: unknown): Promise<void> => {
    store.puts += 1;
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

  return { ctx: { storage } as unknown as CloudflareDurableObjectState, storage: store };
}

/** A request to the limiter's `/admit` route. */
function admitRequest(body: unknown): Request {
  return new Request('https://create-game-limiter.internal/admit', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

/** A request to the limiter's `/release` route. */
function releaseRequest(body: unknown): Request {
  return new Request('https://create-game-limiter.internal/release', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

// ── The Durable Object's own refusals ───────────────────────────────────────

describe('the limiter Durable Object refuses what it cannot understand', () => {
  it('refuses a route it does not have', async () => {
    const { ctx } = fakeDurableObject();
    const limiter = new CreateGameLimiter(ctx, {});

    const response = await limiter.fetch(
      new Request('https://create-game-limiter.internal/whatever', { method: 'POST' }),
    );

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ allowed: false, reason: 'unknown-route' });
  });

  it('refuses an admission that is not a POST', async () => {
    const { ctx } = fakeDurableObject();
    const limiter = new CreateGameLimiter(ctx, {});

    const response = await limiter.fetch(
      new Request('https://create-game-limiter.internal/admit', { method: 'GET' }),
    );

    expect(response.status).toBe(405);
    await expect(response.json()).resolves.toEqual({
      allowed: false,
      reason: 'method-not-allowed',
    });
  });

  it('refuses an admission whose body is not JSON', async () => {
    const { ctx } = fakeDurableObject();
    const limiter = new CreateGameLimiter(ctx, {});

    const response = await limiter.fetch(admitRequest('{not json'));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      allowed: false,
      reason: 'malformed-request',
    });
  });

  it('refuses an admission whose body is not an object', async () => {
    const { ctx } = fakeDurableObject();
    const limiter = new CreateGameLimiter(ctx, {});

    const response = await limiter.fetch(admitRequest('[1,2,3]'));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      allowed: false,
      reason: 'malformed-request',
    });
  });

  it('refuses an admission that names no game', async () => {
    const { ctx } = fakeDurableObject();
    const limiter = new CreateGameLimiter(ctx, {});

    const response = await limiter.fetch(admitRequest({ visitorId: 'visitor-a' }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      allowed: false,
      reason: 'malformed-request',
    });
  });

  it('refuses a release that is not a POST', async () => {
    const { ctx } = fakeDurableObject();
    const limiter = new CreateGameLimiter(ctx, {});

    const response = await limiter.fetch(
      new Request('https://create-game-limiter.internal/release', { method: 'GET' }),
    );

    expect(response.status).toBe(405);
    await expect(response.json()).resolves.toEqual({
      allowed: false,
      reason: 'method-not-allowed',
    });
  });

  it('refuses a release that names no game', async () => {
    const { ctx } = fakeDurableObject();
    const limiter = new CreateGameLimiter(ctx, {});

    const response = await limiter.fetch(releaseRequest({}));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      allowed: false,
      reason: 'malformed-request',
    });
  });

  it('releases nothing when there is no state to release from', async () => {
    const { ctx } = fakeDurableObject();
    const limiter = new CreateGameLimiter(ctx, {});

    const response = await limiter.fetch(releaseRequest({ gameId: 'game-a' }));

    await expect(response.json()).resolves.toEqual({ released: false });
  });

  it('releases nothing when the game was never active', async () => {
    const seed: CreateGameLimiterState = {
      windowStartedAt: Date.now(),
      globalRequests: 0,
      visitors: {},
      activeGames: {},
    };
    const { ctx } = fakeDurableObject(seed);
    const limiter = new CreateGameLimiter(ctx, {});

    const response = await limiter.fetch(releaseRequest({ gameId: 'game-unknown' }));

    await expect(response.json()).resolves.toEqual({ released: false });
  });
});

describe('the limiter Durable Object’s alarm', () => {
  it('does nothing when there is no state to sweep', async () => {
    const { ctx, storage } = fakeDurableObject();
    const limiter = new CreateGameLimiter(ctx, {});

    await limiter.alarm();

    expect(storage.alarm).toBeNull();
    expect(storage.puts).toBe(0);
  });

  it('writes nothing when there is nothing to sweep', async () => {
    const seed: CreateGameLimiterState = {
      windowStartedAt: Date.now(),
      globalRequests: 1,
      visitors: { 'visitor-a': { windowStartedAt: Date.now(), requests: 1 } },
      activeGames: { 'game-a': { visitorId: 'visitor-a', expiresAt: Date.now() + 60_000 } },
    };
    const { ctx, storage } = fakeDurableObject(seed);
    const limiter = new CreateGameLimiter(ctx, {});

    await limiter.alarm();

    expect(storage.puts).toBe(0);
    // The live game still holds its slot, so the sweep is still scheduled.
    expect(storage.alarm).toBeGreaterThan(Date.now());
  });
});

// ── The caller’s side ───────────────────────────────────────────────────────

/** A Durable Object namespace whose stub answers with the given response. */
function namespaceAnswering(answer: Response | (() => Promise<Response>)): {
  readonly namespace: DurableObjectNamespace;
  readonly calls: string[];
} {
  const calls: string[] = [];
  const namespace = {
    idFromName: (name: string) => name,
    get: () => ({
      fetch: async (url: string) => {
        calls.push(url);
        return typeof answer === 'function' ? answer() : answer;
      },
    }),
  };
  return { namespace: namespace as unknown as DurableObjectNamespace, calls };
}

/** A Durable Object namespace whose stub always throws. */
function namespaceThrowing(): DurableObjectNamespace {
  return {
    idFromName: (name: string) => name,
    get: () => ({
      fetch: () => Promise.reject(new Error('the durable object is unreachable')),
    }),
  } as unknown as DurableObjectNamespace;
}

/** A platform rate-limit binding that answers with the given outcome. */
function platformLimit(outcome: { success: boolean } | (() => never)): {
  readonly binding: RateLimit;
  readonly keys: string[];
} {
  const keys: string[] = [];
  const binding = {
    limit: ({ key }: { key: string }) => {
      keys.push(key);
      if (typeof outcome === 'function') {
        outcome();
      }
      return Promise.resolve(outcome);
    },
  };
  return { binding: binding as unknown as RateLimit, keys };
}

describe('the platform rate limit', () => {
  it('refuses the request when the platform refuses it', async () => {
    const { binding, keys } = platformLimit({ success: false });
    const env: WorkerEnv = { CREATE_GAME_RATE_LIMIT: binding };

    const outcome = await admitCreateGame(env, { visitorId: 'visitor-a', gameId: 'game-a' });

    expect(outcome).toEqual({ allowed: false, reason: 'platform-rate-limit' });
    // The counter is keyed on the visitor id, never on a client-supplied address.
    expect(keys).toEqual(['visitor-a']);
  });

  it('fails open when the platform binding itself fails', async () => {
    const { binding } = platformLimit(() => {
      throw new Error('the platform binding failed');
    });
    const { namespace } = namespaceAnswering(
      new Response(JSON.stringify({ allowed: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const env: WorkerEnv = { CREATE_GAME_RATE_LIMIT: binding, CREATE_GAME_LIMITER: namespace };

    const outcome = await admitCreateGame(env, { visitorId: 'visitor-a', gameId: 'game-a' });

    expect(outcome).toEqual({ allowed: true });
  });
});

describe('admitCreateGame fails open', () => {
  it('allows the request when the limiter is not bound at all', async () => {
    const outcome = await admitCreateGame({}, { visitorId: 'visitor-a', gameId: 'game-a' });

    expect(outcome).toEqual({ allowed: true });
  });

  it('allows the request when the limiter answers with an error status', async () => {
    const { namespace } = namespaceAnswering(new Response('nope', { status: 500 }));
    const env: WorkerEnv = { CREATE_GAME_LIMITER: namespace };

    const outcome = await admitCreateGame(env, { visitorId: 'visitor-a', gameId: 'game-a' });

    expect(outcome).toEqual({ allowed: true });
  });

  it('allows the request when the limiter answers with something that is not an object', async () => {
    const { namespace } = namespaceAnswering(
      new Response(JSON.stringify([1, 2, 3]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const env: WorkerEnv = { CREATE_GAME_LIMITER: namespace };

    const outcome = await admitCreateGame(env, { visitorId: 'visitor-a', gameId: 'game-a' });

    expect(outcome).toEqual({ allowed: true });
  });

  it('allows the request when the limiter’s answer has no verdict', async () => {
    const { namespace } = namespaceAnswering(
      new Response(JSON.stringify({ verdict: 'maybe' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const env: WorkerEnv = { CREATE_GAME_LIMITER: namespace };

    const outcome = await admitCreateGame(env, { visitorId: 'visitor-a', gameId: 'game-a' });

    expect(outcome).toEqual({ allowed: true });
  });

  it('allows the request when the limiter cannot be reached', async () => {
    const env: WorkerEnv = { CREATE_GAME_LIMITER: namespaceThrowing() };

    const outcome = await admitCreateGame(env, { visitorId: 'visitor-a', gameId: 'game-a' });

    expect(outcome).toEqual({ allowed: true });
  });
});

describe('admitCreateGame honours a real verdict', () => {
  it('allows the request when the limiter allows it', async () => {
    const { namespace, calls } = namespaceAnswering(
      new Response(JSON.stringify({ allowed: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const env: WorkerEnv = { CREATE_GAME_LIMITER: namespace };

    const outcome = await admitCreateGame(env, { visitorId: 'visitor-a', gameId: 'game-a' });

    expect(outcome).toEqual({ allowed: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('/admit');
  });

  it('refuses the request when the limiter refuses it', async () => {
    const { namespace } = namespaceAnswering(
      new Response(JSON.stringify({ allowed: false, reason: 'per-visitor-rate' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const env: WorkerEnv = { CREATE_GAME_LIMITER: namespace };

    const outcome = await admitCreateGame(env, { visitorId: 'visitor-a', gameId: 'game-a' });

    expect(outcome).toEqual({ allowed: false, reason: 'per-visitor-rate' });
  });

  it('refuses the request without a reason when the limiter gives none', async () => {
    const { namespace } = namespaceAnswering(
      new Response(JSON.stringify({ allowed: false }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const env: WorkerEnv = { CREATE_GAME_LIMITER: namespace };

    const outcome = await admitCreateGame(env, { visitorId: 'visitor-a', gameId: 'game-a' });

    expect(outcome).toEqual({ allowed: false });
  });
});

describe('releaseCreateGame', () => {
  it('does nothing when the limiter is not bound', async () => {
    await expect(releaseCreateGame({}, 'game-a')).resolves.toBeUndefined();
  });

  it('asks the limiter to release the slot', async () => {
    const { namespace, calls } = namespaceAnswering(
      new Response(JSON.stringify({ released: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const env: WorkerEnv = { CREATE_GAME_LIMITER: namespace };

    await releaseCreateGame(env, 'game-a');

    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('/release');
  });

  it('swallows a failure to reach the limiter', async () => {
    const env: WorkerEnv = { CREATE_GAME_LIMITER: namespaceThrowing() };

    await expect(releaseCreateGame(env, 'game-a')).resolves.toBeUndefined();
  });
});
