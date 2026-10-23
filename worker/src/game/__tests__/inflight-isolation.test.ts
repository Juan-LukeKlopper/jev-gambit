/**
 * The in-flight result registry is isolated by game identity (CON-P2-002).
 *
 * Two Durable Object instances share one isolate, so the (previously
 * module-scoped) in-flight registry must never let one game's request wait
 * on — or receive — another game's result. Before the fix, the registry key
 * carried only the branch and the client-supplied idempotency key
 * (`main:<key>`), so two games both playing branch `main` with the same key
 * collided:
 *
 *  - a duplicate of game B could be handed game A's response body
 *    (cross-delivery: the duplicate waits on game A's published promise);
 *  - game A's completion could delete the entry another game's pending
 *    duplicate was waiting on, so the duplicate could never resolve.
 *
 * These tests are deterministic, not racy: each harness is a separate game
 * (its own store) inside the same isolate, and both providers are held open
 * on explicit gates, so the interleaving is fixed by construction.
 */

import { describe, expect, it } from 'vitest';
import type { CreateGameResponse, MoveResponse } from '@jevs-gambit/contracts';

import { createHarness, internalRequest, readJson, type TestHarness } from './helpers.js';
import { handleGameSessionRequest } from '../handler.js';

/** Resolves when `release()` is called; used to hold a provider mid-call. */
interface Gate {
  readonly settled: Promise<void>;
  release(): void;
}

function gate(): Gate {
  let settle: (() => void) | undefined;
  const settled = new Promise<void>((resolve) => {
    settle = resolve;
  });
  return {
    settled,
    release: () => {
      settle?.();
    },
  };
}

/** Lets already-issued requests reach their wait before any gate opens. */
function flush(ms = 10): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(() => resolve(), ms);
  });
}

/** A client's view of one game, as these tests need it. */
interface TestSession {
  readonly gameId: string;
  readonly branchId: string;
  readonly sessionId: string;
}

/** Creates a game with a caller-chosen identifier. */
async function createGame(harness: TestHarness, gameId: string): Promise<CreateGameResponse> {
  const response = await handleGameSessionRequest(
    harness.context,
    internalRequest('/internal/create', {
      requestId: `req-create-${gameId}`,
      gameId,
      provider: 'mock',
      humanColor: 'white',
    }),
  );
  expect(response.status).toBe(200);
  return readJson<CreateGameResponse>(response);
}

/** The verified session claims of a created game. */
async function testSessionOf(
  harness: TestHarness,
  created: CreateGameResponse,
): Promise<TestSession> {
  const claims = await harness.tokens.verify(created.sessionToken);
  return { gameId: created.gameId, branchId: created.branchId, sessionId: claims.sessionId };
}

/** Holds the harness's provider call open until the gate is released. */
function holdProvider(harness: TestHarness, provider: Gate): Promise<void> {
  let started: (() => void) | undefined;
  const startedPromise = new Promise<void>((resolve) => {
    started = resolve;
  });
  harness.adapter.waitFor(provider.settled, () => {
    started?.();
  });
  return startedPromise;
}

/** Plays one human move through the handler. */
function playMove(
  harness: TestHarness,
  session: TestSession,
  options: { readonly move: { from: string; to: string }; readonly idempotencyKey: string },
): Promise<Response> {
  return handleGameSessionRequest(
    harness.context,
    internalRequest('/internal/move', {
      requestId: `req-move-${options.idempotencyKey}`,
      gameId: session.gameId,
      branchId: session.branchId,
      sessionId: session.sessionId,
      idempotencyKey: options.idempotencyKey,
      move: options.move,
    }),
  );
}

/** The parsed move response of a body (tolerates an unawaited request). */
async function readMove(response: Promise<Response> | Response): Promise<MoveResponse> {
  const settled = await response;
  return readJson<MoveResponse>(settled.clone());
}

describe('two games sharing a branch and an idempotency key', () => {
  it('never hands one game the other game’s in-flight result', async () => {
    const gameA = createHarness();
    const gameB = createHarness();

    const createdA = await createGame(gameA, 'g_aaaaaaaaaaaa1');
    const createdB = await createGame(gameB, 'g_bbbbbbbbbbbb1');

    const sessionA = await testSessionOf(gameA, createdA);
    const sessionB = await testSessionOf(gameB, createdB);

    // Both providers answer only when their own gate is released, so that
    // both turns are reliably in flight at the same time.
    const providerA = gate();
    const providerB = gate();
    const startedA = holdProvider(gameA, providerA);
    const startedB = holdProvider(gameB, providerB);

    const move = { from: 'e2', to: 'e4' };
    const key = 'idem-cross-game0001';

    const firstA = playMove(gameA, sessionA, { move, idempotencyKey: key });
    const firstB = playMove(gameB, sessionB, { move, idempotencyKey: key });
    await startedA;
    await startedB;

    // A duplicate of game B's turn, arriving while both turns are mid-flight.
    // It must be answered with game B's own result.
    const duplicateB = playMove(gameB, sessionB, { move, idempotencyKey: key });
    await flush();

    // Game A finishes first. Under the old code this also deleted the
    // *shared* registry entry that game B's duplicate is waiting on.
    providerA.release();
    const bodyA = await readMove(firstA);
    expect(bodyA.gameId).toBe('g_aaaaaaaaaaaa1');

    // Game B's own turn must finish before its duplicate can be answered:
    // a duplicate waits on the in-flight turn's published result, which
    // only exists once the provider has answered.
    providerB.release();
    const duplicateBody = await readMove(duplicateB);
    expect(duplicateBody.gameId).toBe('g_bbbbbbbbbbbb1');

    // Game B's own first request is unaffected by all of the above.
    const bodyB = await readMove(firstB);
    expect(bodyB.gameId).toBe('g_bbbbbbbbbbbb1');
  });
});
