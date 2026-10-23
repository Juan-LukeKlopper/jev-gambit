/**
 * The Durable Object that owns a game.
 *
 * One instance per game. It holds the authoritative state — the game
 * metadata, the branch tree, the decision records, the idempotency records
 * and the budget — and it is the only thing that mutates them.
 *
 * The class itself is deliberately thin. All of the behaviour lives in
 * {@link handleGameSessionRequest}, which takes its environment and its
 * storage explicitly, so that the same code can be tested on Node against
 * an in-memory store.
 */

import type { WorkerEnv } from '../env.js';
import { providerRegistryFor } from '../services/provider.js';
import { createSessionTokens } from '../services/session.js';

import { handleGameSessionRequest, releaseGuardSlot, type GameSessionContext } from './handler.js';
import { DurableObjectGameStore } from './store.js';
import type { GameState, IdempotencyRecord } from './state.js';
import { InFlightResults } from './inflight.js';
import { readGameCleanupPolicy, nextAlarmAt, planExpiredGameSweep } from './limits.js';

export class GameSession {
  readonly #ctx: DurableObjectState;
  readonly #context: GameSessionContext;

  constructor(ctx: DurableObjectState, env: WorkerEnv) {
    this.#ctx = ctx;
    this.#context = {
      env,
      store: new DurableObjectGameStore(ctx.storage),
      registry: providerRegistryFor(env),
      tokens: createSessionTokens(env),
      expectedGameId: ctx.id.name,
      inflight: new InFlightResults(),
      scheduleAlarm: async (when: number | null) => {
        if (when === null) {
          await ctx.storage.deleteAlarm();
        } else {
          await ctx.storage.setAlarm(when);
        }
      },
    };
  }

  async fetch(request: Request): Promise<Response> {
    return handleGameSessionRequest(this.#context, request);
  }

  async alarm(): Promise<void> {
    const store = new DurableObjectGameStore(this.#ctx.storage);
    const state = await store.read();
    if (state === undefined) {
      return;
    }
    const env = this.#context.env;
    const policy = readGameCleanupPolicy(env);
    const now = Date.now();

    // What the sweep does with this game: the game itself, and the turns
    // inside it whose lease has expired.
    const sweep = planExpiredGameSweep(state, now, policy.ttlMs);

    // Game-level expiry: the whole game goes, branches and all.
    if (policy.enabled && sweep.gameExpired) {
      await store.delete();
      return;
    }

    // Turn-level sweep: expired-lease in-flight records.
    let mutated = false;
    const idempotency = { ...state.idempotency };
    const branches = { ...state.branches };
    for (const lease of sweep.expiredLeases) {
      const record = state.idempotency[lease.recordKey];
      if (record === undefined) {
        continue;
      }
      if (!lease.dispatchAttempted) {
        // Abandon: release the guard as a pre-dispatch failure, delete the
        // record and free the branch.
        if (lease.reservationId !== null) {
          await releaseGuardSlot(env, {
            reservationId: lease.reservationId,
            outcome: 'pre-dispatch-failure',
          });
        }
        delete idempotency[lease.recordKey];
        const branch = branches[lease.branchId];
        if (branch !== undefined && branch.pendingTurn?.fingerprint === lease.fingerprint) {
          branches[lease.branchId] = { ...branch, pendingTurn: null };
        }
        mutated = true;
      } else {
        // Ambiguous: no auto-dispatch. The branch is freed as well, so that a
        // game with an ambiguous turn can still be played on — the ambiguity
        // is reported to the client, not used to lock the game for ever.
        idempotency[lease.recordKey] = {
          ...record,
          turnState: 'ambiguous',
          dispatchAttempted: true,
        };
        const branch = branches[lease.branchId];
        if (branch !== undefined && branch.pendingTurn?.fingerprint === lease.fingerprint) {
          branches[lease.branchId] = { ...branch, pendingTurn: null };
        }
        mutated = true;
      }
    }

    let workingState = state;
    if (mutated) {
      const next: GameState = { ...state, idempotency, branches, updatedAt: state.updatedAt };
      await store.update(() => ({ next, result: undefined }));
      const refreshed = await store.read();
      if (refreshed !== undefined) {
        workingState = refreshed;
      }
    }

    // Re-arm to min(game TTL horizon, earliest in-flight lease expiry).
    const gameHorizon = policy.enabled ? nextAlarmAt(workingState, policy.ttlMs) : null;
    const leases = Object.values(workingState.idempotency)
      .filter(
        (r): r is IdempotencyRecord & { readonly leaseUntilAt: number } =>
          r.status === 'in-flight' && r.leaseUntilAt !== undefined,
      )
      .map((r) => r.leaseUntilAt);
    const leaseHorizon = leases.length > 0 ? Math.min(...leases) : null;
    const when: number | null =
      gameHorizon !== null && leaseHorizon !== null
        ? Math.min(gameHorizon, leaseHorizon)
        : (gameHorizon ?? leaseHorizon);
    if (when === null) {
      await this.#ctx.storage.deleteAlarm();
    } else {
      await this.#ctx.storage.setAlarm(when);
    }
  }
}
