/**
 * The storage abstraction behind the Durable Object.
 *
 * The game logic never touches `DurableObjectStorage` directly. It talks to
 * a {@link GameStore}, which has exactly two operations:
 *
 *  - `read` — a consistent snapshot of the state;
 *  - `update` — an atomic read-modify-write.
 *
 * `update` is the whole atomicity story. Two implementations are provided:
 * one backed by real Durable Object storage, and one in memory for tests.
 * Because the game logic is written against the interface, the idempotency
 * and turn-reservation rules can be exercised on Node, with no runtime.
 */

import type { GameState } from './state.js';

/** The key the whole state is stored under. */
export const STATE_KEY = 'game-state';

/** The result of an atomic read-modify-write. */
export interface GameStoreUpdate<T> {
  /** The state to write. `undefined` means "write nothing". */
  readonly next: GameState | undefined;
  /** The value the caller asked for. */
  readonly result: T;
}

/** A consistent, atomically updatable store of game state. */
export interface GameStore {
  /** Reads the current state. */
  read(): Promise<GameState | undefined>;
  /**
   * Reads the state, hands it to `mutate`, and writes back whatever the
   * mutation returns.
   *
   * The mutation runs inside the store's critical section: no other update
   * can interleave with it. It must therefore be free of side effects and
   * must not perform I/O — it may be invoked more than once if the underlying
   * transaction is retried.
   *
   * A mutation that needs to await nothing may be synchronous; one that does
   * may return a promise. Both are awaited the same way.
   */
  update<T>(
    mutate: (current: GameState | undefined) => GameStoreUpdate<T> | Promise<GameStoreUpdate<T>>,
  ): Promise<T>;
  /**
   * Removes the state entirely.
   *
   * Used to roll a half-created game back: if the model's opening move
   * fails, the game must not be left in storage for a client that never
   * learns its identifier.
   */
  delete(): Promise<void>;
}

/**
 * An in-memory store, used by the unit tests.
 *
 * Updates are serialised through a promise chain, which gives the same
 * "one update at a time" guarantee the Durable Object provides.
 */
export class MemoryGameStore implements GameStore {
  #state: GameState | undefined;
  #queue: Promise<unknown> = Promise.resolve();

  /** Creates a store, optionally seeded with a state. */
  constructor(initial: GameState | undefined = undefined) {
    this.#state = initial;
  }

  read(): Promise<GameState | undefined> {
    return this.#enqueue(() => Promise.resolve(this.#state));
  }

  update<T>(
    mutate: (current: GameState | undefined) => GameStoreUpdate<T> | Promise<GameStoreUpdate<T>>,
  ): Promise<T> {
    return this.#enqueue(async () => {
      const outcome = await mutate(this.#state);
      if (outcome.next !== undefined) {
        this.#state = outcome.next;
      }
      return outcome.result;
    });
  }

  async delete(): Promise<void> {
    await this.#enqueue(() => {
      this.#state = undefined;
      return Promise.resolve();
    });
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

/** A store backed by Durable Object storage. */
export class DurableObjectGameStore implements GameStore {
  readonly #storage: DurableObjectStorage;

  constructor(storage: DurableObjectStorage) {
    this.#storage = storage;
  }

  async read(): Promise<GameState | undefined> {
    const state = await this.#storage.get<GameState>(STATE_KEY);
    return state ?? undefined;
  }

  async update<T>(
    mutate: (current: GameState | undefined) => GameStoreUpdate<T> | Promise<GameStoreUpdate<T>>,
  ): Promise<T> {
    return this.#storage.transaction(async (txn) => {
      const current = (await txn.get<GameState>(STATE_KEY)) ?? undefined;
      const outcome = await mutate(current);
      if (outcome.next !== undefined) {
        await txn.put(STATE_KEY, outcome.next);
      }
      return outcome.result;
    });
  }

  async delete(): Promise<void> {
    await this.#storage.delete(STATE_KEY);
  }
}
