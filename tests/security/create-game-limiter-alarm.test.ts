import { env } from 'cloudflare:workers';
import { runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';

declare module 'cloudflare:test' {
  /**
   * Runs the Durable Object's alarm now, if one is scheduled.
   */
  export function runDurableObjectAlarm(stub: unknown): Promise<boolean>;

  /**
   * Runs a callback inside the Durable Object, with its state.
   */
  export function runInDurableObject<T>(
    stub: unknown,
    callback: (
      instance: unknown,
      state: {
        storage: {
          get(key: string): Promise<unknown>;
          put(key: string, value: unknown): Promise<void>;
          getAlarm(): Promise<number | null>;
        };
      },
    ) => T | Promise<T>,
  ): Promise<T>;
}

/** The name of the single limiter object. */
const LIMITER_NAME = 'global';

/** The key the limiter's state is stored under. */
const STATE_KEY = 'create-game-limiter-state';

/** The part of the Durable Object stub this test uses. */
interface LimiterStub {
  fetch(input: string, init?: RequestInit): Promise<Response>;
}

/** The part of the namespace this test uses. */
interface LimiterNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): LimiterStub;
}

/** The limiter's stored state, as far as this test looks at it. */
interface LimiterState {
  readonly activeGames: Readonly<Record<string, { visitorId: string; expiresAt: number }>>;
}

/** The one limiter object. */
function limiterStub(): LimiterStub {
  const namespace = (env as { CREATE_GAME_LIMITER?: LimiterNamespace }).CREATE_GAME_LIMITER;
  expect(namespace, 'the create-game limiter binding is missing').toBeDefined();
  if (namespace === undefined) throw new Error('the create-game limiter binding is missing');
  return namespace.get(namespace.idFromName(LIMITER_NAME));
}

/** Asks the limiter to admit one game. */
async function admit(stub: LimiterStub, visitorId: string, gameId: string): Promise<Response> {
  return stub.fetch('https://create-game-limiter.internal/admit', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ visitorId, gameId }),
  });
}

/** The alarm the limiter has scheduled, if any. */
async function scheduledAlarm(stub: LimiterStub): Promise<number | null> {
  return runInDurableObject(stub, async (_instance, state) => state.storage.getAlarm());
}

/** The limiter's stored state. */
async function readState(stub: LimiterStub): Promise<LimiterState> {
  const state = await runInDurableObject(stub, async (_instance, durable) =>
    durable.storage.get(STATE_KEY),
  );
  return state as LimiterState;
}

describe('the create-game limiter alarm', () => {
  it('arms the TTL sweep when a game is admitted', async () => {
    const stub = limiterStub();

    const response = await admit(stub, 'visitor-a', 'game-live');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ allowed: true });

    // The sweep is armed: an alarm is scheduled for the game's expiry.
    const alarm = await scheduledAlarm(stub);
    expect(alarm).not.toBeNull();
    expect(alarm ?? 0).toBeGreaterThan(Date.now());
  });

  it('sweeps an abandoned game when the alarm runs', async () => {
    const stub = limiterStub();
    await admit(stub, 'visitor-a', 'game-live');

    // Put a game whose TTL has already passed into the state, as if it had
    // been abandoned and its TTL had run out.
    await runInDurableObject(stub, async (_instance, state) => {
      const current = (await state.storage.get(STATE_KEY)) as LimiterState;
      const activeGames = {
        ...current.activeGames,
        'game-dead': { visitorId: 'visitor-a', expiresAt: Date.now() - 1 },
      };
      await state.storage.put(STATE_KEY, { ...current, activeGames });
    });

    const ran = await runDurableObjectAlarm(stub);
    expect(ran).toBe(true);

    // The abandoned game is gone; the live one is still there.
    const state = await readState(stub);
    expect(Object.keys(state.activeGames)).toEqual(['game-live']);

    // The sweep re-armed itself for the game that is still alive.
    const alarm = await scheduledAlarm(stub);
    expect(alarm).not.toBeNull();
    expect(alarm ?? 0).toBeGreaterThan(Date.now());
  });
});
