/**
 * A duplicate branch request shares the first request's result (SEC-P2-007).
 *
 * A branch request that arrives while an identical one is still running used
 * to be refused with a `conflict`. That is what a double-clicked "play this
 * instead" button - or a client retrying a request whose answer was lost -
 * ran into: the player asked for a branch that exists, and was told no.
 *
 * The move path already had the right answer: it joins the in-flight
 * registry, waits for the first request's result and answers with it. The
 * branch path now does the same, and these tests pin the behaviour:
 *
 *  - two concurrent identical requests create **one** branch, and both are
 *    answered with the same result;
 *  - a retry of a completed request is answered from the idempotency record;
 *  - a key reused for a *different* move is still a conflict;
 *  - two games, and two branches of one game, never see each other's result.
 *
 * The tests run against the **real Durable Object** - the real handler, the
 * real in-flight registry, the real idempotency records - through the
 * Durable Object context the harness in `do-harness.ts` builds.
 */

import { afterEach, describe, expect, it } from 'vitest';
import type {
  BranchResponse,
  CreateGameResponse,
  ErrorResponse,
  MoveResponse,
} from '@jevs-gambit/contracts';

import { armFault, disarmAll } from '../faults.js';
import type { IdempotencyRecord } from '../state.js';
import { createGameHost, type GameHost, type GameObject } from './do-harness.js';
import { parseMoveId, readJson } from './helpers.js';

/** A game, as the client sees it. */
interface TestGame {
  readonly object: GameObject;
  readonly gameId: string;
  readonly sessionId: string;
}

/** A hold on the branch reservation point. */
interface Hold {
  /** Settles when a request has reached the point and is being held there. */
  readonly reached: Promise<void>;
  /** Lets the held request continue. */
  release(): void;
}

/**
 * Resolves with the request's answer, or with `null` when the request is
 * still waiting after the budget.
 *
 * The budget is generous on purpose: the work these tests wait for takes
 * about a millisecond, and a busy machine must not be able to turn a
 * scheduling delay into a failure. What the assertion is really about is
 * whether the request is *blocked* - and a blocked request never settles at
 * all, so the budget only decides how long the test is willing to wait for
 * something that will never come.
 */
async function settledWithin<T>(request: Promise<T>, ms = 1000): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expiry = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    return await Promise.race([request, expiry]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

/**
 * Holds the first request that reaches the branch reservation point.
 *
 * The point sits between "the branch has been created" and "its answer has
 * been stored", which is exactly the window in which a duplicate finds the
 * idempotency record in flight. Only the first caller is held: the second
 * one is a different game, or a different branch, and must not be held with
 * it.
 */
function holdFirstCaller(): Hold {
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let reached: (() => void) | undefined;
  const reachedPromise = new Promise<void>((resolve) => {
    reached = resolve;
  });
  let held = false;
  armFault('after-branch-reservation', () => {
    if (held) {
      return undefined;
    }
    held = true;
    reached?.();
    return gate;
  });
  return {
    reached: reachedPromise,
    release: () => release?.(),
  };
}

/** Creates a game and returns the Durable Object that owns it. */
async function createGame(host: GameHost, gameId: string): Promise<TestGame> {
  const object = host.objectFor(gameId);
  const response = await object.fetch('/internal/create', {
    requestId: `req-create-${gameId}`,
    gameId,
    provider: 'mock',
    humanColor: 'white',
  });
  expect(response.status).toBe(200);
  const created = await readJson<CreateGameResponse>(response);
  const claims = await host.tokens.verify(created.sessionToken);
  return { object, gameId, sessionId: claims.sessionId };
}

/**
 * Plays the human's first move and returns the alternatives the model
 * considered.
 */
async function playFirstMove(game: TestGame): Promise<string[]> {
  const response = await game.object.fetch('/internal/move', {
    requestId: 'req-move-00000001',
    gameId: game.gameId,
    branchId: 'main',
    sessionId: game.sessionId,
    idempotencyKey: 'idem-branch-move-01',
    move: { from: 'e2', to: 'e4' },
  });
  expect(response.status).toBe(200);
  const body = await readJson<MoveResponse>(response);
  return body.alternatives.map((alternative) => alternative.id);
}

/** The payload of a branch request. */
function branchPayload(
  game: TestGame,
  options: {
    readonly branchId: string;
    readonly moveId: string;
    readonly idempotencyKey: string;
    readonly requestId: string;
  },
): Record<string, unknown> {
  return {
    requestId: options.requestId,
    gameId: game.gameId,
    branchId: options.branchId,
    sessionId: game.sessionId,
    idempotencyKey: options.idempotencyKey,
    moveId: options.moveId,
  };
}

/** The body without the session token, which is rotated on every answer. */
function withoutToken(body: BranchResponse): Omit<BranchResponse, 'sessionToken'> {
  const { sessionToken, ...rest } = body;
  void sessionToken;
  return rest;
}

/** The idempotency record of a key. */
function recordFor(
  game: TestGame,
  branchId: string,
  idempotencyKey: string,
): IdempotencyRecord | undefined {
  return game.object.state()?.idempotency[`${branchId}:${idempotencyKey}`];
}

afterEach(() => {
  disarmAll();
});

describe('a duplicate branch request', () => {
  it('gives two concurrent identical requests one branch and the same result', async () => {
    const host = createGameHost();
    const game = await createGame(host, 'g_branchconcurrent1');
    const alternatives = await playFirstMove(game);
    const moveId = alternatives[0];
    expect(moveId).toBeDefined();

    const hold = holdFirstCaller();
    const payload = branchPayload(game, {
      branchId: 'main',
      moveId: moveId ?? '',
      idempotencyKey: 'idem-branch-concurrent-01',
      requestId: 'req-branch-0001',
    });

    const first = game.object.fetch('/internal/branch', payload);
    await hold.reached;

    // The duplicate arrives while the first request is still in flight.
    const second = game.object.fetch('/internal/branch', {
      ...payload,
      requestId: 'req-branch-0002',
    });

    // The duplicate is waiting for the first request's result, not answering
    // with a conflict of its own.
    const early = await settledWithin(second, 100);
    expect(early).toBeNull();

    hold.release();

    const [firstResponse, secondResponse] = await Promise.all([first, second]);
    expect(firstResponse.status).toBe(200);
    expect(secondResponse.status).toBe(200);

    const firstBody = await readJson<BranchResponse>(firstResponse);
    const secondBody = await readJson<BranchResponse>(secondResponse);
    expect(secondBody.branchId).toBe(firstBody.branchId);
    expect(secondBody.fen).toBe(firstBody.fen);
    expect(secondBody.history).toEqual(firstBody.history);

    // Exactly one branch was created.
    const state = game.object.state();
    expect(Object.keys(state?.branches ?? {})).toHaveLength(2);

    // And a branch costs no provider call: the guard was consulted for the
    // move alone.
    expect(host.guard.reservations).toBe(1);
  });

  it('answers a retry whose first answer was lost with the branch', async () => {
    const host = createGameHost();
    const game = await createGame(host, 'g_branchretry00001');
    const alternatives = await playFirstMove(game);
    const moveId = alternatives[0];

    const payload = branchPayload(game, {
      branchId: 'main',
      moveId: moveId ?? '',
      idempotencyKey: 'idem-branch-retry-0001',
      requestId: 'req-branch-0003',
    });

    const first = await game.object.fetch('/internal/branch', payload);
    expect(first.status).toBe(200);
    const firstBody = await readJson<BranchResponse>(first);

    // The answer was lost in transit; the client sends the same request again.
    const retry = await game.object.fetch('/internal/branch', {
      ...payload,
      requestId: 'req-branch-0004',
    });
    expect(retry.status).toBe(200);
    const retryBody = await readJson<BranchResponse>(retry);
    expect(retryBody.branchId).toBe(firstBody.branchId);

    // The stored answer was replayed: everything but the rotated token is the
    // body the first request produced.
    expect(withoutToken(retryBody)).toEqual(withoutToken(firstBody));

    // No second branch was created.
    const state = game.object.state();
    expect(Object.keys(state?.branches ?? {})).toHaveLength(2);
  });

  it('answers a completed duplicate from the idempotency record', async () => {
    const host = createGameHost();
    const game = await createGame(host, 'g_branchduplicate01');
    const alternatives = await playFirstMove(game);
    const moveId = alternatives[0];

    const payload = branchPayload(game, {
      branchId: 'main',
      moveId: moveId ?? '',
      idempotencyKey: 'idem-branch-completed-1',
      requestId: 'req-branch-0005',
    });

    const first = await game.object.fetch('/internal/branch', payload);
    expect(first.status).toBe(200);
    const recordAfterFirst = recordFor(game, 'main', 'idem-branch-completed-1');
    expect(recordAfterFirst?.status).toBe('completed');
    expect(recordAfterFirst?.response).not.toBeNull();

    const duplicate = await game.object.fetch('/internal/branch', {
      ...payload,
      requestId: 'req-branch-0006',
    });
    expect(duplicate.status).toBe(200);

    // The record was not touched: the duplicate was answered from it.
    const recordAfterDuplicate = recordFor(game, 'main', 'idem-branch-completed-1');
    expect(recordAfterDuplicate).toEqual(recordAfterFirst);
  });

  it('refuses a different move under the same key', async () => {
    const host = createGameHost();
    const game = await createGame(host, 'g_branchconflict001');
    const alternatives = await playFirstMove(game);
    const first = alternatives[0];
    const second = alternatives[1];
    expect(first).toBeDefined();
    expect(second).toBeDefined();

    const key = 'idem-branch-conflict-01';
    const accepted = await game.object.fetch(
      '/internal/branch',
      branchPayload(game, {
        branchId: 'main',
        moveId: first ?? '',
        idempotencyKey: key,
        requestId: 'req-branch-0007',
      }),
    );
    expect(accepted.status).toBe(200);

    const refused = await game.object.fetch(
      '/internal/branch',
      branchPayload(game, {
        branchId: 'main',
        moveId: second ?? '',
        idempotencyKey: key,
        requestId: 'req-branch-0008',
      }),
    );
    expect(refused.status).toBe(409);
    const error = await readJson<ErrorResponse>(refused);
    expect(error.error.code).toBe('conflict');

    // The refused request created nothing.
    const state = game.object.state();
    expect(Object.keys(state?.branches ?? {})).toHaveLength(2);
  });
});

describe('two games, one idempotency key', () => {
  it("never hands one game the other game's branch", async () => {
    const host = createGameHost();
    const gameA = await createGame(host, 'g_crossgame00001');
    const gameB = await createGame(host, 'g_crossgame00002');
    const alternativesA = await playFirstMove(gameA);
    const alternativesB = await playFirstMove(gameB);

    const hold = holdFirstCaller();
    const firstA = gameA.object.fetch(
      '/internal/branch',
      branchPayload(gameA, {
        branchId: 'main',
        moveId: alternativesA[0] ?? '',
        idempotencyKey: 'idem-branch-crossgame-01',
        requestId: 'req-branch-0009',
      }),
    );
    await hold.reached;

    // The other game asks for a branch with the same key while the first
    // game's request is in flight. It must not wait for it, and it must not
    // be given its result.
    const firstB = gameB.object.fetch(
      '/internal/branch',
      branchPayload(gameB, {
        branchId: 'main',
        moveId: alternativesB[0] ?? '',
        idempotencyKey: 'idem-branch-crossgame-01',
        requestId: 'req-branch-0010',
      }),
    );
    const settledB = await settledWithin(firstB);
    expect(settledB).not.toBeNull();

    hold.release();

    const [responseA, responseB] = await Promise.all([firstA, firstB]);
    expect(responseA.status).toBe(200);
    expect(responseB.status).toBe(200);

    const bodyA = await readJson<BranchResponse>(responseA);
    const bodyB = await readJson<BranchResponse>(responseB);
    expect(bodyA.gameId).toBe('g_crossgame00001');
    expect(bodyB.gameId).toBe('g_crossgame00002');
    expect(bodyB.branchId).not.toBe(bodyA.branchId);
  });
});

describe('two branches of one game, one idempotency key', () => {
  it("never hands one branch the other branch's result", async () => {
    const host = createGameHost();
    const game = await createGame(host, 'g_crossbranch001');
    const alternatives = await playFirstMove(game);

    // A fork of the mainline, and a move played on it, so that the fork has
    // a decision of its own to branch from.
    const forked = await game.object.fetch(
      '/internal/branch',
      branchPayload(game, {
        branchId: 'main',
        moveId: alternatives[0] ?? '',
        idempotencyKey: 'idem-branch-fork-000001',
        requestId: 'req-branch-0011',
      }),
    );
    expect(forked.status).toBe(200);
    const fork = await readJson<BranchResponse>(forked);

    const onFork = await game.object.fetch('/internal/move', {
      requestId: 'req-move-00000002',
      gameId: game.gameId,
      branchId: fork.branchId,
      sessionId: game.sessionId,
      idempotencyKey: 'idem-branch-move-02',
      move: parseMoveId(fork.legalMoves[0]?.id ?? 'a1a2'),
    });
    expect(onFork.status).toBe(200);
    const forkAlternatives = (await readJson<MoveResponse>(onFork)).alternatives.map(
      (alternative) => alternative.id,
    );
    expect(forkAlternatives.length).toBeGreaterThan(0);

    const hold = holdFirstCaller();
    const onMain = game.object.fetch(
      '/internal/branch',
      branchPayload(game, {
        branchId: 'main',
        moveId: alternatives[1] ?? '',
        idempotencyKey: 'idem-branch-samekey-01',
        requestId: 'req-branch-0012',
      }),
    );
    await hold.reached;

    // The other branch asks for a branch with the same key while the first
    // one is in flight. It must not wait for it.
    const onForkBranch = game.object.fetch(
      '/internal/branch',
      branchPayload(game, {
        branchId: fork.branchId,
        moveId: forkAlternatives[0] ?? '',
        idempotencyKey: 'idem-branch-samekey-01',
        requestId: 'req-branch-0013',
      }),
    );
    const settledFork = await settledWithin(onForkBranch);
    expect(settledFork).not.toBeNull();

    hold.release();

    const [mainResponse, forkResponse] = await Promise.all([onMain, onForkBranch]);
    expect(mainResponse.status).toBe(200);
    expect(forkResponse.status).toBe(200);

    const mainBody = await readJson<BranchResponse>(mainResponse);
    const forkBody = await readJson<BranchResponse>(forkResponse);
    expect(forkBody.branchId).not.toBe(mainBody.branchId);
    expect(forkBody.branchId).not.toBe(fork.branchId);
  });
});
