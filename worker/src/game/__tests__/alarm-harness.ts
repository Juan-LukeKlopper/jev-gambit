/**
 * The Durable Object's alarm, on Node.
 *
 * The alarm is the only thing that sweeps a game's state, so the tests that
 * cover the sweep need to be able to fire it. A Durable Object's storage is
 * a small, explicit interface - get, put, delete, transaction, and the two
 * alarm methods - so a double for it is a few lines. With it, the *real*
 * `GameSession` runs the *real* sweep on Node, with no runtime and no
 * Durable Object.
 */

import type { WorkerEnv } from '../../env.js';
import { GameSession } from '../session.js';
import type { GameState } from '../state.js';

/** What one alarm run did. */
export interface AlarmRun {
  /** The state after the alarm, or `undefined` when the game was removed. */
  readonly state: GameState | undefined;
  /** The times the Durable Object armed its alarm for, in epoch ms. */
  readonly alarms: readonly number[];
  /** Whether the alarm was disarmed. */
  readonly disarmed: boolean;
}

/**
 * Runs the Durable Object's alarm over a game's state.
 *
 * The state is seeded into the storage double, the alarm runs, and the
 * resulting state is returned: `undefined` means the game was swept away.
 */
export async function runGameAlarm(state: GameState, env: WorkerEnv): Promise<AlarmRun> {
  const data = new Map<string, unknown>([['game-state', state]]);
  const alarms: number[] = [];
  let disarmed = false;

  const storage = {
    get: (key: string): Promise<unknown> => Promise.resolve(data.get(key)),
    put: (key: string, value: unknown): Promise<void> => {
      data.set(key, value);
      return Promise.resolve();
    },
    delete: (key: string): Promise<boolean> => Promise.resolve(data.delete(key)),
    transaction: <T>(
      callback: (txn: {
        get: (key: string) => Promise<unknown>;
        put: (key: string, value: unknown) => Promise<void>;
        delete: (key: string) => Promise<boolean>;
      }) => Promise<T>,
    ): Promise<T> =>
      callback({
        get: (key: string): Promise<unknown> => Promise.resolve(data.get(key)),
        put: (key: string, value: unknown): Promise<void> => {
          data.set(key, value);
          return Promise.resolve();
        },
        delete: (key: string): Promise<boolean> => Promise.resolve(data.delete(key)),
      }),
    setAlarm: (when: number): Promise<void> => {
      alarms.push(when);
      return Promise.resolve();
    },
    deleteAlarm: (): Promise<void> => {
      disarmed = true;
      return Promise.resolve();
    },
    getAlarm: (): Promise<number | null> => Promise.resolve(alarms[alarms.length - 1] ?? null),
  };

  const ctx = {
    id: { name: state.gameId },
    storage,
  } as unknown as DurableObjectState;

  const session = new GameSession(ctx, env);
  await session.alarm();

  return {
    state: data.get('game-state') as GameState | undefined,
    alarms,
    disarmed,
  };
}
