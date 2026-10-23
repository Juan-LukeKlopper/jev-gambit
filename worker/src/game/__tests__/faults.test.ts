/**
 * Failure injection at the turn lifecycle's boundaries (CON-P2-003).
 *
 * The turn lifecycle has eight named boundaries, and every one of them is a
 * place where the server can lose something: a reservation, a provider
 * answer, a commit, a guard slot. This file injects a failure at each of
 * them and asserts what must still be true afterwards:
 *
 *  - the game is never corrupted: an illegal model move is never accepted, a
 *    human move is never applied twice, and one reserved turn never commits
 *    two model moves;
 *  - the client is never told a lie: a move that was not committed is never
 *    reported as committed, and one game's result never reaches another game;
 *  - the game is never stranded: every failure leaves a path the client can
 *    take, and an ambiguously billed request is never silently retried;
 *  - the deployment's money and the visitor's credentials are never leaked.
 *
 * The faults are armed through `faults.ts`, which has no production surface:
 * there is no environment variable and no endpoint that arms one.
 */

import { afterEach, describe, expect, it } from 'vitest';
import type { ErrorResponse, MoveResponse } from '@jevs-gambit/contracts';
import { replayGame } from '@jevs-gambit/chess-core';

import { armFault, disarmAll, isFaultArmed, type FaultPoint } from '../faults.js';
import { handleGameSessionRequest } from '../handler.js';
import type { GameState } from '../state.js';
import type { GameStore, GameStoreUpdate } from '../store.js';
import {
  createHarness,
  internalRequest,
  readJson,
  testEnv,
  type GuardStub,
  type TestHarness,
} from './helpers.js';
import { runGameAlarm } from './alarm-harness.js';

/** The idempotency key the server keeps for a request on `main`. */
function recordKeyOf(idempotencyKey: string): string {
  return `main:${idempotencyKey}`;
}

/** A session, as a client holds it. */
interface TestSession {
  readonly gameId: string;
  readonly branchId: string;
  readonly sessionId: string;
}

async function startGame(
  harness: TestHarness,
  options: { gameId?: string } = {},
): Promise<TestSession> {
  const response = await handleGameSessionRequest(
    harness.context,
    internalRequest('/internal/create', {
      requestId: 'req-create-0001',
      gameId: options.gameId ?? 'g_testgame0001',
      provider: 'mock',
      humanColor: 'white',
    }),
  );
  expect(response.status).toBe(200);
  const body = await readJson<{ gameId: string; branchId: string; sessionToken: string }>(response);
  const claims = await harness.tokens.verify(body.sessionToken);
  return { gameId: body.gameId, branchId: body.branchId, sessionId: claims.sessionId };
}

async function playMove(
  harness: TestHarness,
  session: TestSession,
  options: {
    move: { from: string; to: string; promotion?: string };
    idempotencyKey: string;
    sessionId?: string;
  },
): Promise<Response> {
  return handleGameSessionRequest(
    harness.context,
    internalRequest('/internal/move', {
      requestId: 'req-move-0001',
      gameId: session.gameId,
      branchId: session.branchId,
      sessionId: options.sessionId ?? session.sessionId,
      idempotencyKey: options.idempotencyKey,
      move: options.move,
    }),
  );
}

/** The state of a game that must exist. */
function requireState(state: GameState | undefined): GameState {
  if (state === undefined) {
    throw new Error('the game state is missing');
  }
  return state;
}

/** A legal move for the human to play on the current line of a branch. */
function humanMoveFrom(state: GameState, branchId = 'main'): { from: string; to: string } {
  const branch = state.branches[branchId];
  const moves = branch?.moves ?? [];
  for (const move of replayGame(state.startFen, moves).legalMoves()) {
    const probe = replayGame(state.startFen, moves);
    const outcome = probe.moveById(move.id);
    if (!outcome.ok || probe.status.over) {
      continue;
    }
    return { from: move.from, to: move.to };
  }
  throw new Error('the position has no move that keeps the game alive');
}

/**
 * A guard that records what it was asked to release.
 *
 * The stub in the shared helpers counts reservations and releases; this one
 * also remembers the outcome each release carried, so a test can tell a
 * refund from a charge that stands.
 */
function recordingGuard(): { guard: GuardStub; outcomes: string[] } {
  const state = { reservations: 0, releases: 0 };
  const outcomes: string[] = [];
  const namespace = {
    idFromName: (name: string) => ({ name, toString: () => name }),
    get: () => ({
      fetch: async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const request = new Request(input, init);
        const url = new URL(request.url);
        if (url.pathname === '/reserve') {
          state.reservations += 1;
          return Response.json({
            allowed: true,
            reservationId: `res-${state.reservations}`,
            remaining: 100,
            inFlight: state.reservations - state.releases,
          });
        }
        state.releases += 1;
        const body = await request.json<{ outcome?: unknown }>();
        outcomes.push(typeof body.outcome === 'string' ? body.outcome : 'unknown');
        return Response.json({ released: true });
      },
    }),
  } as unknown as DurableObjectNamespace;

  const guard: GuardStub = {
    namespace,
    get reservations() {
      return state.reservations;
    },
    get releases() {
      return state.releases;
    },
  };
  return { guard, outcomes };
}

/** A state whose in-flight leases have all expired, as time would do. */
function withExpiredLeases(state: GameState): GameState {
  const idempotency: Record<string, GameState['idempotency'][string]> = {};
  for (const [key, record] of Object.entries(state.idempotency)) {
    idempotency[key] = { ...record, leaseUntilAt: Date.now() - 1 };
  }
  return { ...state, idempotency };
}

/**
 * A store that fails one of its updates.
 *
 * The window between the guard reservation and the dispatch is the one the
 * named boundaries do not cover, and it is the window in which a turn can
 * fail after the deployment's slot was taken. A storage failure is the
 * honest way to reach it.
 */
class FlakyStore implements GameStore {
  readonly #inner: GameStore;
  #failingUpdate = -1;
  #updates = 0;

  constructor(inner: GameStore) {
    this.#inner = inner;
  }

  /** Makes the n-th update from now fail. */
  failUpdate(number: number): void {
    this.#failingUpdate = number;
    this.#updates = 0;
  }

  read(): Promise<GameState | undefined> {
    return this.#inner.read();
  }

  update<T>(
    mutate: (current: GameState | undefined) => GameStoreUpdate<T> | Promise<GameStoreUpdate<T>>,
  ): Promise<T> {
    this.#updates += 1;
    if (this.#failingUpdate === this.#updates) {
      this.#failingUpdate = -1;
      throw new Error('injected: storage failure');
    }
    return this.#inner.update(mutate);
  }

  delete(): Promise<void> {
    return this.#inner.delete();
  }
}

afterEach(() => {
  disarmAll();
});

describe('the fault-injection mechanism', () => {
  it('arms and disarms a fault without any production surface', () => {
    expect(isFaultArmed('before-reservation')).toBe(false);
    armFault('before-reservation', () => undefined);
    expect(isFaultArmed('before-reservation')).toBe(true);
    disarmAll();
    expect(isFaultArmed('before-reservation')).toBe(false);
  });

  it('knows all eight boundaries', () => {
    const points: FaultPoint[] = [
      'before-reservation',
      'after-reservation',
      'before-dispatch',
      'during-dispatch',
      'after-response-before-commit',
      'after-commit-before-response',
      'during-guard-release',
      'during-recovery-and-client-retry',
    ];
    for (const point of points) {
      armFault(point, () => undefined);
      expect(isFaultArmed(point)).toBe(true);
      disarmAll();
      expect(isFaultArmed(point)).toBe(false);
    }
  });
});

describe('the before-reservation boundary', () => {
  it('reserves nothing, calls no provider, and leaves the game retryable', async () => {
    const harness = createHarness();
    const session = await startGame(harness);

    armFault('before-reservation', () => {
      throw new Error('injected: before-reservation');
    });

    const response = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: 'idem-fault-0001',
    });

    // The client is told the request failed. It is never told a move
    // happened.
    expect(response.status).toBe(500);
    const error = await readJson<ErrorResponse>(response);
    expect(error.error.code).toBe('internal-error');

    const state = await harness.store.read();
    // No reservation was created.
    expect(Object.keys(state?.idempotency ?? {})).toHaveLength(0);
    expect(state?.branches.main?.pendingTurn).toBeNull();
    // No provider call was made, and nothing was written to the line.
    expect(harness.adapter.calls).toHaveLength(0);
    expect(state?.branches.main?.moves).toEqual([]);

    // The client can retry cleanly: the same request, the same key.
    disarmAll();
    const retry = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: 'idem-fault-0001',
    });
    expect(retry.status).toBe(200);
    const body = await readJson<MoveResponse>(retry);
    expect(body.ply).toBe(2);
    expect(harness.adapter.calls).toHaveLength(1);
  });
});

describe('the after-reservation boundary', () => {
  it('leaves a recoverable reservation and commits no model move', async () => {
    const harness = createHarness();
    const session = await startGame(harness);
    const key = 'idem-fault-0002';

    armFault('after-reservation', () => {
      throw new Error('injected: after-reservation');
    });

    const response = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: key,
    });
    expect(response.status).toBe(500);
    disarmAll();

    // The reservation exists: the turn is held, and it is held durably.
    const state = await harness.store.read();
    const record = state?.idempotency[recordKeyOf(key)];
    expect(record?.status).toBe('in-flight');
    expect(record?.turnState).toBe('reserved');
    expect(record?.dispatchAttempted).toBe(false);
    expect(state?.branches.main?.pendingTurn?.fingerprint).toBe(record?.fingerprint);

    // No model move was committed, and the provider was never called.
    expect(harness.adapter.calls).toHaveLength(0);
    expect(state?.branches.main?.moves).toEqual([]);

    // The client's retry does not start a second provider call.
    const retry = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: key,
    });
    expect(retry.status).toBe(409);
    expect(harness.adapter.calls).toHaveLength(0);

    // The reservation is recovered by the sweep: the lease expires, the
    // Durable Object's alarm abandons the turn, and the branch is free.
    if (state === undefined) {
      throw new Error('the game state is missing');
    }
    const swept = await runGameAlarm(withExpiredLeases(state), harness.env);
    expect(swept.state?.idempotency[recordKeyOf(key)]).toBeUndefined();
    expect(swept.state?.branches.main?.pendingTurn).toBeNull();
    await harness.store.update(() => ({ next: swept.state, result: undefined }));

    // A subsequent correct request works, and commits exactly one model
    // move.
    const after = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: key,
    });
    expect(after.status).toBe(200);
    const body = await readJson<MoveResponse>(after);
    expect(body.ply).toBe(2);
    expect(body.modelMove).not.toBeNull();
    expect(harness.adapter.calls).toHaveLength(1);

    const finalState = await harness.store.read();
    expect(finalState?.branches.main?.moves).toHaveLength(2);
  });
});

describe('the before-dispatch boundary', () => {
  it('dispatches nothing, gives the reservation back, and lets the game continue', async () => {
    const harness = createHarness();
    const session = await startGame(harness);
    const key = 'idem-fault-0003';

    armFault('before-dispatch', () => {
      throw new Error('injected: before-dispatch');
    });

    const response = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: key,
    });
    expect(response.status).toBe(500);
    disarmAll();

    const state = await harness.store.read();
    // The reservation was given back: the turn never reached the provider,
    // so nothing is left holding the branch.
    expect(state?.idempotency[recordKeyOf(key)]).toBeUndefined();
    expect(state?.branches.main?.pendingTurn).toBeNull();
    expect(state?.branches.main?.moves).toEqual([]);
    expect(harness.adapter.calls).toHaveLength(0);

    // The client may play the same move again.
    const retry = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: key,
    });
    expect(retry.status).toBe(200);
    const body = await readJson<MoveResponse>(retry);
    expect(body.ply).toBe(2);
    expect(harness.adapter.calls).toHaveLength(1);
  });
});

describe('the during-dispatch boundary', () => {
  it('leaves the turn ambiguous, never retries it, and never leaks the provider error', async () => {
    const harness = createHarness();
    const session = await startGame(harness);
    const key = 'idem-fault-0004';

    // The provider's own failure may echo the credential, so the fault
    // carries a secret in its message.
    armFault('during-dispatch', () => {
      throw new Error('provider failed: sk-secret-key-0123456789');
    });

    const response = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: key,
    });
    expect(response.status).toBe(500);
    const raw = await response.text();
    // The secret never crosses the wire.
    expect(raw).not.toContain('sk-secret-key-0123456789');
    disarmAll();

    const state = await harness.store.read();
    const record = state?.idempotency[recordKeyOf(key)];
    // The turn is ambiguous: the dispatch was recorded, so the server cannot
    // know whether the provider was reached.
    expect(record?.turnState).toBe('ambiguous');
    expect(record?.dispatchAttempted).toBe(true);
    // Nothing was committed.
    expect(state?.branches.main?.moves).toEqual([]);
    expect(harness.adapter.calls).toHaveLength(0);

    // The client is not retried for it: the same request is answered with
    // the recovery guidance, and no second call is made.
    const retry = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: key,
    });
    expect(retry.status).toBe(409);
    const error = await readJson<ErrorResponse>(retry);
    expect(error.error.code).toBe('turn-ambiguous');
    expect(error.error.message).not.toBe('');
    expect(harness.adapter.calls).toHaveLength(0);

    // And the game is not stranded: the client can play on.
    const onward = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: 'idem-fault-0004b',
    });
    expect(onward.status).toBe(200);
  });
});

describe('the after-response-before-commit boundary', () => {
  it('loses the provider result, marks the turn ambiguous and never retries it', async () => {
    const harness = createHarness();
    const session = await startGame(harness);
    const key = 'idem-fault-0005';

    armFault('after-response-before-commit', () => {
      throw new Error('injected: after-response-before-commit');
    });

    const response = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: key,
    });
    // The client never receives a success for a move that was not
    // committed.
    expect(response.status).toBe(500);
    disarmAll();

    const state = await harness.store.read();
    const record = state?.idempotency[recordKeyOf(key)];
    expect(record?.turnState).toBe('ambiguous');
    expect(record?.dispatchAttempted).toBe(true);
    // The model answered, but the answer was lost: nothing was written.
    expect(harness.adapter.calls).toHaveLength(1);
    expect(state?.branches.main?.moves).toEqual([]);
    expect(state?.branches.main?.lastDecisionId).toBeNull();

    // The client's retry gets the recovery guidance, and the model is not
    // asked again: an ambiguously billed request is never silently retried.
    const retry = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: key,
    });
    expect(retry.status).toBe(409);
    const error = await readJson<ErrorResponse>(retry);
    expect(error.error.code).toBe('turn-ambiguous');
    expect(harness.adapter.calls).toHaveLength(1);

    // The game is not stranded: the client can play on.
    const onward = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: 'idem-fault-0005b',
    });
    expect(onward.status).toBe(200);
    const onwardBody = await readJson<MoveResponse>(onward);
    expect(onwardBody.ply).toBe(2);
  });
});

describe('the after-commit-before-response boundary', () => {
  it('commits the move even though the response was lost', async () => {
    const harness = createHarness();
    const session = await startGame(harness);
    const key = 'idem-fault-0006';

    armFault('after-commit-before-response', () => {
      throw new Error('injected: after-commit-before-response');
    });

    const response = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: key,
    });
    expect(response.status).toBe(500);
    disarmAll();

    // The move IS committed: the response was lost, not the move.
    const state = await harness.store.read();
    expect(state?.branches.main?.moves).toHaveLength(2);
    expect(state?.idempotency[recordKeyOf(key)]?.status).toBe('completed');
    expect(state?.idempotency[recordKeyOf(key)]?.turnState).toBe('committed');

    // The client's retry with the same key returns the committed result,
    // and does not commit a second model move.
    const retry = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: key,
    });
    expect(retry.status).toBe(200);
    const body = await readJson<MoveResponse>(retry);
    expect(body.ply).toBe(2);
    expect(body.modelMove).not.toBeNull();
    expect(harness.adapter.calls).toHaveLength(1);

    const after = await harness.store.read();
    expect(after?.branches.main?.moves).toHaveLength(2);
  });
});

describe('the during-guard-release boundary', () => {
  it('neither leaks the capacity nor wedges the game when the release fails', async () => {
    const { guard, outcomes } = recordingGuard();
    const harness = createHarness({ guard });
    const session = await startGame(harness);

    // The release fails once, transiently.
    let failures = 1;
    armFault('during-guard-release', () => {
      if (failures > 0) {
        failures -= 1;
        throw new Error('injected: during-guard-release');
      }
    });

    const response = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: 'idem-fault-0007',
    });
    disarmAll();

    // The move is committed and the client is told so: a failed release is
    // a cleanup failure, not a game failure.
    expect(response.status).toBe(200);
    const body = await readJson<MoveResponse>(response);
    expect(body.ply).toBe(2);

    // The capacity came back: the release was retried, and it succeeded.
    expect(guard.releases).toBe(guard.reservations);
    expect(outcomes).toContain('post-dispatch');

    // The game is not wedged: the next move works.
    const state = await harness.store.read();
    const next = await playMove(harness, session, {
      move: humanMoveFrom(requireState(state)),
      idempotencyKey: 'idem-fault-0007b',
    });
    expect(next.status).toBe(200);
    expect(harness.adapter.calls).toHaveLength(2);
  });

  it('does not fail the request when the release keeps failing', async () => {
    const { guard, outcomes } = recordingGuard();
    const harness = createHarness({ guard });
    const session = await startGame(harness);

    armFault('during-guard-release', () => {
      throw new Error('injected: during-guard-release');
    });

    const response = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: 'idem-fault-0007c',
    });
    disarmAll();

    // The request still succeeds, and the game is still playable.
    expect(response.status).toBe(200);
    const state = await harness.store.read();
    expect(state?.branches.main?.moves).toHaveLength(2);

    const next = await playMove(harness, session, {
      move: humanMoveFrom(requireState(state)),
      idempotencyKey: 'idem-fault-0007d',
    });
    expect(next.status).toBe(200);
    // The slot was not returned: the guard's own lease reclaims it, and
    // the release that did not happen is not hidden.
    expect(guard.releases).toBeLessThan(guard.reservations);
    expect(outcomes.length).toBeLessThan(guard.reservations);
  });
});

describe('the during-recovery-and-client-retry boundary', () => {
  it('commits nothing when the recovery fails, and exactly one model move when it succeeds', async () => {
    const harness = createHarness({
      env: { ...testEnv(), RECOVERY_DISPATCH_ENABLED: 'true' },
    });
    const session = await startGame(harness);
    const key = 'idem-fault-0008';

    // The first turn ends ambiguously: the model answered, the commit did
    // not happen.
    armFault('after-response-before-commit', () => {
      throw new Error('injected: after-response-before-commit');
    });
    const failed = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: key,
    });
    expect(failed.status).toBe(500);
    disarmAll();

    // The recovery attempt fails at its own boundary.
    armFault('during-recovery-and-client-retry', () => {
      throw new Error('injected: during-recovery-and-client-retry');
    });
    const recovery = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: key,
    });
    expect(recovery.status).toBe(500);
    disarmAll();

    const afterFailure = await harness.store.read();
    // The failed recovery committed nothing.
    expect(afterFailure?.branches.main?.moves).toEqual([]);
    expect(afterFailure?.idempotency[recordKeyOf(key)]?.turnState).toBe('ambiguous');
    expect(afterFailure?.branches.main?.pendingTurn).toBeNull();

    // The client's retry recovers the turn: the human's move is replayed and
    // exactly one model move is committed.
    const recovered = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: key,
    });
    expect(recovered.status).toBe(200);
    const body = await readJson<MoveResponse>(recovered);
    expect(body.ply).toBe(2);
    expect(body.humanMove.id).toBe('e2e4');
    expect(body.modelMove).not.toBeNull();

    const state = await harness.store.read();
    expect(state?.branches.main?.moves).toHaveLength(2);
    expect(state?.branches.main?.moves[0]).toEqual({ from: 'e2', to: 'e4' });
    expect(state?.idempotency[recordKeyOf(key)]?.turnState).toBe('committed');
    // One call for the lost answer, one for the recovery: two model moves
    // were *offered*, and exactly one was committed.
    expect(harness.adapter.calls).toHaveLength(2);
  });

  it('recovers the turn at most once, so an ambiguously billed request is never retried for ever', async () => {
    const harness = createHarness({
      env: { ...testEnv(), RECOVERY_DISPATCH_ENABLED: 'true' },
    });
    const session = await startGame(harness);
    const key = 'idem-fault-0008b';

    armFault('after-response-before-commit', () => {
      throw new Error('injected: after-response-before-commit');
    });
    const failed = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: key,
    });
    expect(failed.status).toBe(500);
    disarmAll();

    // The first recovery succeeds.
    const first = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: key,
    });
    expect(first.status).toBe(200);
    const callsAfterRecovery = harness.adapter.calls.length;

    // A second recovery is refused: the turn is committed, and the client
    // is answered from the record.
    const second = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: key,
    });
    expect(second.status).toBe(200);
    expect(harness.adapter.calls).toHaveLength(callsAfterRecovery);
  });
});

describe('the compare-and-swap of a recovered turn', () => {
  it('never overwrites a newer committed turn', async () => {
    const harness = createHarness({
      env: { ...testEnv(), RECOVERY_DISPATCH_ENABLED: 'true' },
    });
    const session = await startGame(harness);
    const key = 'idem-fault-0009';

    armFault('after-response-before-commit', () => {
      throw new Error('injected: after-response-before-commit');
    });
    const failed = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: key,
    });
    expect(failed.status).toBe(500);
    disarmAll();

    // While the recovery is in flight, a newer turn commits on the branch.
    armFault('after-reservation', async () => {
      await harness.store.update((current) => {
        if (current === undefined) {
          return { next: undefined, result: undefined };
        }
        const branch = current.branches.main;
        if (branch === undefined) {
          return { next: undefined, result: undefined };
        }
        const next: GameState = {
          ...current,
          branches: {
            ...current.branches,
            main: {
              ...branch,
              moves: [
                { from: 'e2', to: 'e4' },
                { from: 'e7', to: 'e5' },
              ],
              pendingTurn: null,
              resignation: null,
            },
          },
          idempotency: {
            ...current.idempotency,
            'main:idem-newer': {
              status: 'completed',
              fingerprint: 'main|e2e4',
              branchId: 'main',
              sessionId: current.sessionId,
              startedAt: Date.now(),
              response: '{"newer":true}',
              statusCode: 200,
            },
          },
        };
        return { next, result: undefined };
      });
    });

    const recovery = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: key,
    });
    disarmAll();

    // The stale recovery lost its compare-and-swap: it is refused, and the
    // client is told the game moved on.
    expect(recovery.status).toBe(409);
    const error = await readJson<ErrorResponse>(recovery);
    expect(error.error.code).toBe('conflict');

    // The newer turn survives, untouched.
    const state = await harness.store.read();
    expect(state?.branches.main?.moves).toEqual([
      { from: 'e2', to: 'e4' },
      { from: 'e7', to: 'e5' },
    ]);
    expect(state?.idempotency['main:idem-newer']?.status).toBe('completed');
    expect(state?.idempotency['main:idem-newer']?.response).toBe('{"newer":true}');
    // The stale turn was not committed.
    expect(state?.idempotency[recordKeyOf(key)]?.turnState).toBe('ambiguous');
  });

  it('never overwrites the turn that completed its own key', async () => {
    const harness = createHarness({
      env: { ...testEnv(), RECOVERY_DISPATCH_ENABLED: 'true' },
    });
    const session = await startGame(harness);
    const key = 'idem-fault-0010';

    armFault('after-response-before-commit', () => {
      throw new Error('injected: after-response-before-commit');
    });
    const failed = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: key,
    });
    expect(failed.status).toBe(500);
    disarmAll();

    // The very same key is completed by a newer turn while the recovery is
    // in flight.
    armFault('after-reservation', async () => {
      await harness.store.update((current) => {
        if (current === undefined) {
          return { next: undefined, result: undefined };
        }
        const record = current.idempotency[recordKeyOf(key)];
        if (record === undefined) {
          return { next: undefined, result: undefined };
        }
        const next: GameState = {
          ...current,
          idempotency: {
            ...current.idempotency,
            [recordKeyOf(key)]: {
              ...record,
              status: 'completed',
              response: '{"newer":true}',
              turnState: 'committed',
            },
          },
        };
        return { next, result: undefined };
      });
    });

    const recovery = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: key,
    });
    disarmAll();

    expect(recovery.status).toBe(409);

    // The newer turn survives: its response is still the one on record.
    const state = await harness.store.read();
    expect(state?.idempotency[recordKeyOf(key)]?.status).toBe('completed');
    expect(state?.idempotency[recordKeyOf(key)]?.response).toBe('{"newer":true}');
    expect(state?.branches.main?.moves).toEqual([]);
  });
});

describe('the invariants that hold at every boundary', () => {
  it("never returns one game's result to another game", async () => {
    const first = createHarness();
    const second = createHarness();
    const firstSession = await startGame(first, { gameId: 'g_first00000001' });
    const secondSession = await startGame(second, { gameId: 'g_second0000001' });

    // The first game's turn fails; the second game's turn succeeds.
    armFault('after-response-before-commit', () => {
      throw new Error('injected: after-response-before-commit');
    });
    const failed = await playMove(first, firstSession, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: 'idem-fault-0011',
    });
    expect(failed.status).toBe(500);
    disarmAll();

    const succeeded = await playMove(second, secondSession, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: 'idem-fault-0012',
    });
    expect(succeeded.status).toBe(200);
    const body = await readJson<MoveResponse>(succeeded);
    expect(body.gameId).toBe('g_second0000001');
    expect(body.branchId).toBe('main');

    // The first game is untouched by the second game's success.
    const state = await first.store.read();
    expect(state?.branches.main?.moves).toEqual([]);
    expect(state?.gameId).toBe('g_first00000001');
  });

  it('never applies the human move twice, and never commits two model moves for one turn', async () => {
    const harness = createHarness();
    const session = await startGame(harness);
    const key = 'idem-fault-0013';

    armFault('after-commit-before-response', () => {
      throw new Error('injected: after-commit-before-response');
    });
    const response = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: key,
    });
    expect(response.status).toBe(500);
    disarmAll();

    // The retry replays the committed result; it does not apply the human
    // move again.
    const retry = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: key,
    });
    expect(retry.status).toBe(200);

    const state = await harness.store.read();
    const moves = state?.branches.main?.moves ?? [];
    expect(moves).toHaveLength(2);
    expect(moves[0]).toEqual({ from: 'e2', to: 'e4' });
    // The line is a legal one: the rules layer can replay it.
    expect(() => replayGame(state?.startFen ?? '', moves)).not.toThrow();
    expect(harness.adapter.calls).toHaveLength(1);
  });

  it("never spends the deployment's allowance on a turn that never reached the provider", async () => {
    const { guard, outcomes } = recordingGuard();
    const harness = createHarness({ guard });
    const session = await startGame(harness);

    armFault('before-dispatch', () => {
      throw new Error('injected: before-dispatch');
    });
    const response = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: 'idem-fault-0014',
    });
    disarmAll();

    expect(response.status).toBe(500);
    // The turn never reached the provider, so the guard was never asked for
    // a slot: nothing was charged, and nothing has to be given back.
    expect(guard.reservations).toBe(0);
    expect(outcomes).toEqual([]);
  });

  it('gives the allowance back when the turn fails after the slot was taken but before the dispatch', async () => {
    const { guard, outcomes } = recordingGuard();
    const harness = createHarness({ guard });
    const session = await startGame(harness);

    // The storage fails between the guard reservation and the dispatch.
    const flaky = new FlakyStore(harness.store);
    const context = { ...harness.context, store: flaky };
    flaky.failUpdate(2);

    const response = await handleGameSessionRequest(
      context,
      internalRequest('/internal/move', {
        requestId: 'req-move-0001',
        gameId: session.gameId,
        branchId: session.branchId,
        sessionId: session.sessionId,
        idempotencyKey: 'idem-fault-0014b',
        move: { from: 'e2', to: 'e4' },
      }),
    );

    expect(response.status).toBe(500);
    // The slot was taken, so it is given back with the pre-dispatch outcome:
    // the allowance is not spent on a call that never happened.
    expect(guard.reservations).toBe(1);
    expect(outcomes).toContain('pre-dispatch-failure');
    expect(harness.adapter.calls).toHaveLength(0);
  });

  it('never refunds an allowance for a turn that may have been billed', async () => {
    const { guard, outcomes } = recordingGuard();
    const harness = createHarness({ guard });
    const session = await startGame(harness);

    armFault('during-dispatch', () => {
      throw new Error('injected: during-dispatch');
    });
    const response = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: 'idem-fault-0015',
    });
    disarmAll();

    expect(response.status).toBe(500);
    // The dispatch was recorded, so the release is ambiguous and the charge
    // stands.
    expect(outcomes).toContain('ambiguous');
    expect(outcomes).not.toContain('pre-dispatch-failure');
  });
});
