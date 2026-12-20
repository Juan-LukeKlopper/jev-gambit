/**
 * The **real** Durable Object, driven on Node.
 *
 * The concurrency tests have to run against the real thing: the game
 * service's behaviour under two simultaneous requests depends on Durable
 * Object semantics - the exclusive transaction, the single instance per game,
 * the input gate that lets a second request in while the first is waiting -
 * and a Node mock of the handler would be asserting against a fiction.
 *
 * So this harness builds the pieces the runtime provides and nothing else:
 *
 *  - a **storage double** whose `transaction` is exclusive and whose
 *    operations are serialised, exactly as Durable Object storage is;
 *  - a **Durable Object context** carrying that storage and the game's name;
 *  - the **real** {@link GameSession} class, constructed with that context.
 *
 * Everything above the storage line is the production code: the real
 * handler, the real in-flight registry, the real idempotency records, the
 * real session tokens. The provider is the real deterministic mock, so no
 * credential and no network call is involved.
 *
 * The host models the isolate: one Durable Object instance per game, all of
 * them sharing one environment - which is what makes the cross-game
 * isolation of the in-flight registry observable at all.
 */

import type { WorkerEnv } from '../../env.js';
import { createSessionTokens, type SessionTokens } from '../../services/session.js';
import { GameSession } from '../session.js';
import type { GameState } from '../state.js';

import { TEST_SIGNING_KEY, stubGuard, type GuardStub } from './helpers.js';

/** The transaction handle Durable Object storage hands to a transaction. */
interface StorageTransaction {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<boolean>;
}

/**
 * A Durable Object storage double.
 *
 * Two properties matter for the tests and both are modelled faithfully:
 *
 *  - a transaction is **exclusive**: no other storage operation interleaves
 *    with it, so a read-modify-write cannot be torn;
 *  - operations are **serialised in the order they were started**, so the
 *    request that got there first is the one that writes first.
 */
class StorageDouble {
  readonly #data = new Map<string, unknown>();
  #queue: Promise<unknown> = Promise.resolve();
  readonly alarms: number[] = [];
  #disarmed = false;

  /** Whether the alarm was disarmed rather than armed. */
  get disarmed(): boolean {
    return this.#disarmed;
  }

  /** The stored state, for assertions. */
  snapshot(): GameState | undefined {
    return this.#data.get('game-state') as GameState | undefined;
  }

  /** Writes a state directly, for a test that needs a known position. */
  seed(state: GameState): Promise<void> {
    return this.put('game-state', state);
  }

  get<T>(key: string): Promise<T | undefined> {
    return this.#enqueue(() => Promise.resolve(this.#data.get(key) as T | undefined));
  }

  put<T>(key: string, value: T): Promise<void> {
    return this.#enqueue(() => {
      this.#data.set(key, value);
      return Promise.resolve();
    });
  }

  delete(key: string): Promise<boolean> {
    return this.#enqueue(() => Promise.resolve(this.#data.delete(key)));
  }

  transaction<T>(callback: (txn: StorageTransaction) => Promise<T>): Promise<T> {
    return this.#enqueue(async () => {
      const txn: StorageTransaction = {
        get: <V>(key: string) => Promise.resolve(this.#data.get(key) as V | undefined),
        put: <V>(key: string, value: V) => {
          this.#data.set(key, value);
          return Promise.resolve();
        },
        delete: (key: string) => Promise.resolve(this.#data.delete(key)),
      };
      return callback(txn);
    });
  }

  setAlarm(when: number): Promise<void> {
    this.alarms.push(when);
    return Promise.resolve();
  }

  deleteAlarm(): Promise<void> {
    this.#disarmed = true;
    return Promise.resolve();
  }

  getAlarm(): Promise<number | null> {
    return Promise.resolve(this.alarms[this.alarms.length - 1] ?? null);
  }

  #enqueue<T>(job: () => Promise<T>): Promise<T> {
    const result = this.#queue.then(job, job);
    this.#queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}

/** One Durable Object instance: a game. */
export interface GameObject {
  /** The game's identifier, which is also the Durable Object's name. */
  readonly gameId: string;
  /** The authoritative state, for assertions. */
  readonly state: () => GameState | undefined;
  /** Writes a state directly, for a test that needs a known position. */
  seed(state: GameState): Promise<void>;
  /** Sends an internal request to the Durable Object. */
  fetch(path: string, payload: unknown): Promise<Response>;
}

/** The isolate: several games, one environment, one registry per game. */
export interface GameHost {
  /** The environment every Durable Object of this host runs in. */
  readonly env: WorkerEnv;
  /** The deployment-wide inference guard, stubbed and counted. */
  readonly guard: GuardStub;
  /** The session tokens of this environment. */
  readonly tokens: SessionTokens;
  /** The namespace the routes forward a request through. */
  readonly namespace: DurableObjectNamespace;
  /** The Durable Object that owns a game, created on first use. */
  objectFor(gameId: string): GameObject;
}

/** Builds a host with a fresh environment. */
export function createGameHost(overrides: Partial<WorkerEnv> = {}): GameHost {
  const guard = stubGuard();
  const env: WorkerEnv = {
    STATE_SIGNING_KEY: TEST_SIGNING_KEY,
    STATE_SIGNING_KEY_ID: 'k1',
    ...overrides,
    INFERENCE_GUARD: guard.namespace,
  };
  const tokens = createSessionTokens(env);
  const objects = new Map<string, GameObject>();
  const objectFor = (gameId: string): GameObject => {
    const existing = objects.get(gameId);
    if (existing !== undefined) {
      return existing;
    }
    const storage = new StorageDouble();
    const ctx = {
      id: { name: gameId },
      storage,
    } as unknown as DurableObjectState;
    // The real Durable Object class, with the real handler behind it.
    const session = new GameSession(ctx, env);
    const object: GameObject = {
      gameId,
      state: () => storage.snapshot(),
      seed: (state: GameState) => storage.seed(state),
      fetch: (path: string, payload: unknown): Promise<Response> =>
        session.fetch(
          new Request(`https://game.internal${path}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload),
          }),
        ),
    };
    objects.set(gameId, object);
    return object;
  };

  const namespace = {
    idFromName: (name: string) => ({ name, toString: () => name }),
    get: (id: { name: string }) => {
      const object = objectFor(id.name);
      return {
        fetch: async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
          const request = new Request(input, init);
          const path = new URL(request.url).pathname;
          const payload = await request.json<unknown>();
          return object.fetch(path, payload);
        },
      };
    },
  } as unknown as DurableObjectNamespace;

  // The binding the routes forward a request through. It is set after the
  // namespace exists, because the namespace closes over the objects and the
  // objects close over the environment.
  env.GAME_STATE = namespace;

  return { env, guard, tokens, namespace, objectFor };
}
