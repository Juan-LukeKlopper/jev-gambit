/**
 * The game service, end to end over its own protocol.
 *
 * These tests drive the Durable Object's handler with an in-memory store
 * and a recording provider. They assert on behaviour that matters:
 *
 *  - an illegal move and a finished game are both refused *before* the
 *    provider is called;
 *  - a provider that names a move which was never offered fails closed;
 *  - a repeated request never causes a second provider call;
 *  - a branch is a real line, replayed from the moves.
 */

import { describe, expect, it } from 'vitest';
import { DEFAULT_POSITION, replayGame, type ReplayMove } from '@jevs-gambit/chess-core';
import type {
  BranchResponse,
  CreateGameResponse,
  ErrorResponse,
  GameStateResponse,
  MoveResponse,
} from '@jevs-gambit/contracts';

import { handleGameSessionRequest } from '../handler.js';
import {
  SCHOLARS_MATE,
  createHarness,
  internalRequest,
  parseMoveId,
  readJson,
  seedState,
  type TestHarness,
} from './helpers.js';

async function createGame(
  harness: TestHarness,
  options: { humanColor?: 'white' | 'black'; gameId?: string } = {},
): Promise<CreateGameResponse> {
  const response = await handleGameSessionRequest(
    harness.context,
    internalRequest('/internal/create', {
      requestId: 'req-create-0001',
      gameId: options.gameId ?? 'g_testgame0001',
      provider: 'mock',
      humanColor: options.humanColor ?? 'white',
    }),
  );
  expect(response.status).toBe(200);
  return readJson<CreateGameResponse>(response);
}

/**
 * The client's view of its own session.
 *
 * The server rotates the session identifier on every state change, so a
 * session id that was superseded stops working immediately. The helper below
 * adopts the new one after each successful move, exactly as a real client
 * does when it stores the token from the latest response.
 */
interface TestSession {
  readonly gameId: string;
  branchId: string;
  sessionId: string;
}

async function sessionFor(harness: TestHarness, created: CreateGameResponse): Promise<TestSession> {
  const claims = await harness.tokens.verify(created.sessionToken);
  return { gameId: created.gameId, branchId: created.branchId, sessionId: claims.sessionId };
}

async function playMove(
  harness: TestHarness,
  session: TestSession,
  options: {
    move: { from: string; to: string; promotion?: string };
    idempotencyKey: string;
    requestId?: string;
    /**
     * Send with this session identifier instead of the current one, and do
     * not adopt the token that comes back. Used to replay a request exactly
     * as it was first made.
     */
    sessionId?: string;
  },
): Promise<Response> {
  const response = await handleGameSessionRequest(
    harness.context,
    internalRequest('/internal/move', {
      requestId: options.requestId ?? 'req-move-0001',
      gameId: session.gameId,
      branchId: session.branchId,
      sessionId: options.sessionId ?? session.sessionId,
      idempotencyKey: options.idempotencyKey,
      move: options.move,
    }),
  );

  if (response.status === 200 && options.sessionId === undefined) {
    const body = await readJson<MoveResponse>(response.clone());
    const claims = await harness.tokens.verify(body.sessionToken);
    session.sessionId = claims.sessionId;
    session.branchId = body.branchId;
  }

  return response;
}

describe('game creation', () => {
  it('creates a game without calling the provider', async () => {
    const harness = createHarness();
    const created = await createGame(harness);

    expect(created.gameId).toBe('g_testgame0001');
    expect(created.branchId).toBe('main');
    expect(created.provider).toBe('mock');
    expect(created.humanColor).toBe('white');
    expect(created.turn).toBe('white');
    expect(created.legalMoves.length).toBeGreaterThan(0);
    expect(created.sessionToken.length).toBeGreaterThan(16);
    expect(harness.adapter.calls).toHaveLength(0);
  });

  it('lets the model open the game when the human plays black', async () => {
    const harness = createHarness();
    const created = await createGame(harness, { humanColor: 'black' });

    expect(harness.adapter.calls).toHaveLength(1);
    expect(created.turn).toBe('black');
    expect(created.fen).not.toBe(DEFAULT_POSITION);
  });
});

describe('human moves', () => {
  it('refuses an illegal move before the provider is called', async () => {
    const harness = createHarness();
    const created = await createGame(harness);

    const session = await sessionFor(harness, created);
    const response = await playMove(harness, session, {
      move: { from: 'e2', to: 'e5' },
      idempotencyKey: 'idem-illegal-0001',
    });

    expect(response.status).toBe(422);
    const error = await readJson<ErrorResponse>(response);
    expect(error.error.code).toBe('illegal-move');
    expect(harness.adapter.calls).toHaveLength(0);
  });

  it('refuses a move in a finished game without calling the provider', async () => {
    const harness = createHarness({
      state: seedState({
        branches: {
          main: {
            branchId: 'main',
            parentBranchId: null,
            parentDecisionId: null,
            moves: SCHOLARS_MATE,
            lastDecisionId: null,
            pendingTurn: null,
            resignation: null,
          },
        },
      }),
    });
    const created = await createGame(harness);

    const session = await sessionFor(harness, created);
    const response = await playMove(harness, session, {
      move: { from: 'e7', to: 'e6' },
      idempotencyKey: 'idem-gameover-01',
    });

    expect(response.status).toBe(409);
    const error = await readJson<ErrorResponse>(response);
    expect(error.error.code).toBe('game-over');
    expect(harness.adapter.calls).toHaveLength(0);
  });

  it('plays the human move and the model reply', async () => {
    const harness = createHarness();
    const created = await createGame(harness);

    const session = await sessionFor(harness, created);
    const response = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: 'idem-move-000001',
    });

    expect(response.status).toBe(200);
    const body = await readJson<MoveResponse>(response);
    expect(body.humanMove.id).toBe('e2e4');
    expect(body.modelMove).not.toBeNull();
    expect(body.ply).toBe(2);
    expect(body.history).toHaveLength(2);
    expect(body.decision?.selectedId).toBe(body.modelMove?.id);
    expect(harness.adapter.calls).toHaveLength(1);
  });

  it('records the position and the line from before the model moved', async () => {
    const harness = createHarness();
    const created = await createGame(harness);

    const session = await sessionFor(harness, created);
    await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: 'idem-move-000002',
    });

    const state = await harness.store.read();
    const branch = state?.branches.main;
    expect(branch).toBeDefined();
    const decisionId = branch?.lastDecisionId;
    expect(decisionId).toBeDefined();
    expect(decisionId).not.toBeNull();
    if (decisionId === undefined || decisionId === null) {
      return;
    }
    const decision = state?.decisions[decisionId];
    expect(decision).toBeDefined();
    if (decision === undefined) {
      return;
    }

    const expected = replayGame(DEFAULT_POSITION, [{ from: 'e2', to: 'e4' }]);
    expect(decision.fen).toBe(expected.fen);
    expect(decision.movesBefore).toEqual([{ from: 'e2', to: 'e4' }]);
    expect(decision.selectedId).not.toBe('');
    expect(decision.alternatives.length).toBeGreaterThan(0);
    expect(
      decision.alternatives.some((alternative) => alternative.id === decision.selectedId),
    ).toBe(false);
    expect(decision.ply).toBe(1);
  });

  it('fails closed when the provider names a move that was never offered', async () => {
    const harness = createHarness({ selector: () => 'a1a8' });
    const created = await createGame(harness);

    const session = await sessionFor(harness, created);
    const response = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: 'idem-move-000003',
    });

    expect(response.status).toBe(502);
    const error = await readJson<ErrorResponse>(response);
    expect(error.error.code).toBe('invalid-provider-selection');

    // No fallback move was played: the line is untouched.
    const state = await harness.store.read();
    expect(state?.branches.main?.moves).toEqual([]);
    expect(state?.branches.main?.lastDecisionId).toBeNull();
  });
});

describe('idempotency', () => {
  it('replays a completed request without calling the provider again', async () => {
    const harness = createHarness();
    const created = await createGame(harness);

    const session = await sessionFor(harness, created);
    const originalSessionId = session.sessionId;

    const first = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: 'idem-same-000001',
    });
    const firstBody = await readJson<MoveResponse>(first);

    // The very same request, replayed exactly as it was first made: the same
    // key, the same move and the same session.
    const second = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: 'idem-same-000001',
      sessionId: originalSessionId,
    });
    const secondBody = await readJson<MoveResponse>(second);

    expect(second.status).toBe(200);
    // The result is the one that already happened. The session token is the
    // one exception: the server rotates it on every state change, so the
    // replay carries a current token rather than the one that was live when
    // the move was first made.
    expect(secondBody.ply).toBe(firstBody.ply);
    expect(secondBody.fen).toBe(firstBody.fen);
    expect(secondBody.turn).toBe(firstBody.turn);
    expect(secondBody.history).toEqual(firstBody.history);
    expect(secondBody.modelMove).toEqual(firstBody.modelMove);
    expect(secondBody.decision).toEqual(firstBody.decision);

    // And the provider was called exactly once.
    expect(harness.adapter.calls).toHaveLength(1);
  });

  it('refuses a second request while the first is still running', async () => {
    const harness = createHarness();
    const created = await createGame(harness);

    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started: (() => void) | undefined;
    const startedPromise = new Promise<void>((resolve) => {
      started = resolve;
    });
    harness.adapter.waitFor(gate, () => started?.());

    const session = await sessionFor(harness, created);
    const first = playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: 'idem-race-0000001',
    });
    await startedPromise;

    const second = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: 'idem-race-0000001',
    });
    expect(second.status).toBe(409);
    const error = await readJson<ErrorResponse>(second);
    expect(error.error.code).toBe('conflict');
    expect(harness.adapter.calls).toHaveLength(1);

    release?.();
    const firstResponse = await first;
    expect(firstResponse.status).toBe(200);
    expect(harness.adapter.calls).toHaveLength(1);
  });

  it('refuses a key that is reused for a different move', async () => {
    const harness = createHarness();
    const created = await createGame(harness);

    const session = await sessionFor(harness, created);
    await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: 'idem-conflict-001',
    });

    const response = await playMove(harness, session, {
      move: { from: 'd2', to: 'd4' },
      idempotencyKey: 'idem-conflict-001',
    });

    expect(response.status).toBe(409);
    const error = await readJson<ErrorResponse>(response);
    expect(error.error.code).toBe('conflict');
    expect(harness.adapter.calls).toHaveLength(1);
  });
});

describe('budget', () => {
  it('does not spend budget on a provider that is not billable', async () => {
    const harness = createHarness({ billable: false });
    const created = await createGame(harness);

    const session = await sessionFor(harness, created);
    await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: 'idem-budget-00001',
    });

    const state = await harness.store.read();
    expect(state?.budget.used).toBe(0);
  });

  it('refuses a billable request once the budget is spent, without calling the provider', async () => {
    const harness = createHarness({
      billable: true,
      env: {
        STATE_SIGNING_KEY: 'test-signing-key-for-the-game-service-0123456789',
        SESSION_PAID_REQUEST_BUDGET: '1',
      },
    });
    const created = await createGame(harness);

    const session = await sessionFor(harness, created);
    const first = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: 'idem-budget-00002',
    });
    expect(first.status).toBe(200);
    expect(harness.adapter.calls).toHaveLength(1);

    const second = await playMove(harness, session, {
      move: { from: 'd2', to: 'd4' },
      idempotencyKey: 'idem-budget-00003',
    });
    expect(second.status).toBe(429);
    const error = await readJson<ErrorResponse>(second);
    expect(error.error.code).toBe('rate-limited');
    expect(harness.adapter.calls).toHaveLength(1);
  });
});

describe('branching', () => {
  async function branchAfterMove(
    harness: TestHarness,
    moveId: string,
  ): Promise<{ response: Response; created: CreateGameResponse }> {
    const created = await createGame(harness);
    const session = await sessionFor(harness, created);
    await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: 'idem-branch-00001',
    });
    const response = await handleGameSessionRequest(
      harness.context,
      internalRequest('/internal/branch', {
        requestId: 'req-branch-0001',
        gameId: created.gameId,
        branchId: session.branchId,
        sessionId: session.sessionId,
        idempotencyKey: 'idem-branch-00002',
        moveId,
      }),
    );
    return { response, created };
  }

  it('creates a branch from an alternative the model considered', async () => {
    const harness = createHarness();
    const created = await createGame(harness);
    const session = await sessionFor(harness, created);
    const moveResponse = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: 'idem-branch-00003',
    });
    const body = await readJson<MoveResponse>(moveResponse);
    const alternative = body.alternatives[0];
    expect(alternative).toBeDefined();
    if (alternative === undefined) {
      return;
    }

    const claims = await harness.tokens.verify(body.sessionToken);
    const response = await handleGameSessionRequest(
      harness.context,
      internalRequest('/internal/branch', {
        requestId: 'req-branch-0002',
        gameId: created.gameId,
        branchId: 'main',
        sessionId: claims.sessionId,
        idempotencyKey: 'idem-branch-00004',
        moveId: alternative.id,
      }),
    );

    expect(response.status).toBe(200);
    const branch = await readJson<BranchResponse>(response);
    expect(branch.branchId).not.toBe('main');
    expect(branch.branchId.startsWith('b_')).toBe(true);

    // The branch is the line before the model's move, plus the alternative.
    const expectedMoves: ReplayMove[] = [
      { from: 'e2', to: 'e4' },
      parseMoveId(alternative.id) as ReplayMove,
    ];
    const expected = replayGame(DEFAULT_POSITION, expectedMoves);
    expect(branch.fen).toBe(expected.fen);
    expect(branch.ply).toBe(2);
    expect(branch.history.map((move) => move.id)).toEqual(['e2e4', alternative.id]);

    // The original branch is untouched.
    const state = await harness.store.read();
    expect(state?.branches.main?.moves).toHaveLength(2);
    expect(state?.branches.main?.parentBranchId).toBeNull();

    // No provider call: the distribution was already on disk.
    expect(harness.adapter.calls).toHaveLength(1);
  });

  it('refuses a move the model did not consider', async () => {
    const harness = createHarness();
    const { response } = await branchAfterMove(harness, 'a1a8');

    expect(response.status).toBe(422);
    const error = await readJson<ErrorResponse>(response);
    expect(error.error.code).toBe('invalid-provider-selection');
  });

  it('refuses to branch from a branch with no decision', async () => {
    const harness = createHarness();
    const created = await createGame(harness);
    const claims = await harness.tokens.verify(created.sessionToken);

    const response = await handleGameSessionRequest(
      harness.context,
      internalRequest('/internal/branch', {
        requestId: 'req-branch-0003',
        gameId: created.gameId,
        branchId: 'main',
        sessionId: claims.sessionId,
        idempotencyKey: 'idem-branch-00005',
        moveId: 'e7e5',
      }),
    );

    expect(response.status).toBe(422);
    const error = await readJson<ErrorResponse>(response);
    expect(error.error.code).toBe('invalid-provider-selection');
    expect(harness.adapter.calls).toHaveLength(0);
  });
});

describe('state', () => {
  it('returns the state of a branch', async () => {
    const harness = createHarness();
    const created = await createGame(harness);
    const session = await sessionFor(harness, created);
    const claims = await harness.tokens.verify(
      (
        await readJson<MoveResponse>(
          await playMove(harness, session, {
            move: { from: 'e2', to: 'e4' },
            idempotencyKey: 'idem-state-000001',
          }),
        )
      ).sessionToken,
    );

    const response = await handleGameSessionRequest(
      harness.context,
      internalRequest('/internal/state', {
        requestId: 'req-state-0001',
        gameId: created.gameId,
        branchId: 'main',
        sessionId: claims.sessionId,
      }),
    );

    expect(response.status).toBe(200);
    const body = await readJson<GameStateResponse>(response);
    expect(body.ply).toBe(2);
    expect(body.history).toHaveLength(2);
    expect(body.legalMoves.length).toBeGreaterThan(0);
  });
});
