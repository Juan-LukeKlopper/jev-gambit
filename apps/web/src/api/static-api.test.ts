/**
 * The browser-only BYOK API.
 *
 * These tests pin two different promises:
 *  - the deterministic mock and all game mechanics (moves, branches,
 *    resignation, terminal status) run locally with no network at all;
 *  - the Jev path offers the model only the complete legal move set from
 *    chess-core, checks the returned identifier belongs to that set, and
 *    never stores or echoes the visitor's key.
 */

import { CONTRACT_VERSION } from '@jevs-gambit/contracts';
import type { MoveRequest, Square, VisitorCredential } from '@jevs-gambit/contracts';
import { describe, expect, it } from 'vitest';

import { ApiError } from './errors.js';
import { StaticGambitApi } from './static-api.js';

const TEST_KEY = 'not-a-real-jev-key-0001';
const JEV_CREDENTIAL: VisitorCredential = { provider: 'jev', apiKey: TEST_KEY };

/** A minimal fetch double that records calls and returns the handler's response. */
function stubFetch(handler: (call: number, body: unknown) => Response) {
  const calls: { url: string; body: unknown; headers: HeadersInit | undefined }[] = [];
  const fetchImpl = ((input: RequestInfo | URL, init?: RequestInit) => {
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
    calls.push({
      url: typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
      body,
      headers: init?.headers,
    });
    return Promise.resolve(handler(calls.length - 1, body));
  }) as typeof fetch;
  return { calls, fetchImpl };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function jevAnswer(
  choice: string,
  probabilities: Record<string, number> = { [choice]: 0.7 },
  overrides: Record<string, unknown> = {},
): Response {
  return jsonResponse({
    model: 'jev-test-1',
    answers: {
      move: {
        type: 'choice',
        choice,
        confidence: 0.7,
        probabilities,
      },
    },
    usage: { input_tokens: 120, output_tokens: 4 },
    ...overrides,
  });
}

async function expectApiError(
  promise: Promise<unknown>,
  code: string,
  status?: number,
): Promise<ApiError> {
  let caught: unknown;
  try {
    await promise;
  } catch (error: unknown) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ApiError);
  const error = caught as ApiError;
  expect(error.code).toBe(code);
  if (status !== undefined) {
    expect(error.status).toBe(status);
  }
  return error;
}

function moveRequest(
  session: { gameId: string; branchId: string; sessionToken: string },
  from: Square,
  to: Square,
  extra: { credential?: VisitorCredential } = {},
): MoveRequest {
  return {
    gameId: session.gameId,
    branchId: session.branchId,
    sessionToken: session.sessionToken,
    move: { from, to },
    idempotencyKey: `test-${from}${to}-${Math.random().toString(16).slice(2)}`,
    ...extra,
  };
}

describe('the static provider catalogue', () => {
  it('offers Jev as BYOK and the mock as the free demo, with demoMode true', async () => {
    const api = new StaticGambitApi();
    const providers = await api.providers();

    expect(providers.contractVersion).toBe(CONTRACT_VERSION);
    expect(providers.demoMode).toBe(true);
    expect(providers.providers.map((provider) => provider.id)).toEqual(['jev', 'mock']);
    const jev = providers.providers.find((provider) => provider.id === 'jev');
    expect(jev).toMatchObject({
      label: 'Jev (TypeSafe)',
      supportsByok: true,
      billable: true,
      configured: false,
    });
    const mock = providers.providers.find((provider) => provider.id === 'mock');
    expect(mock).toMatchObject({
      label: 'Mock (deterministic)',
      supportsByok: false,
      billable: false,
      configured: true,
    });
  });
});

describe('the local deterministic mock game', () => {
  it('creates a game, replies deterministically, and keeps an authoritative history', async () => {
    const api = new StaticGambitApi();
    const created = await api.createGame({ provider: 'mock', humanColor: 'white' });
    expect(created.provider).toBe('mock');
    expect(created.humanColor).toBe('white');
    expect(created.turn).toBe('white');
    expect(created.legalMoves).toHaveLength(20);

    const session = {
      gameId: created.gameId,
      branchId: created.branchId,
      sessionToken: created.sessionToken,
    };
    const moved = await api.submitMove(moveRequest(session, 'e2', 'e4'));

    expect(moved.humanMove.san).toBe('e4');
    expect(moved.modelMove?.san).toBe('a5');
    expect(moved.history.map((move) => move.san)).toEqual(['e4', 'a5']);
    expect(moved.decision?.provider).toBe('mock');
    expect(moved.decision?.model).toBe('mock-deterministic');
    expect(moved.decision?.selectedId).toBe(moved.modelMove?.id);
    expect(moved.decision?.hasProbabilities).toBe(true);
    expect(moved.alternatives).toHaveLength(19);
    expect(moved.alternatives.every((alternative) => alternative.probability >= 0)).toBe(true);
    expect(moved.status.over).toBe(false);

    const state = await api.gameState(session);
    expect(state.history.map((move) => move.san)).toEqual(['e4', 'a5']);
    expect(state.ply).toBe(2);
    expect(state.legalMoves.length).toBeGreaterThan(0);
  });

  it('rejects an illegal move without changing the game', async () => {
    const api = new StaticGambitApi();
    const created = await api.createGame({ provider: 'mock', humanColor: 'white' });
    const session = {
      gameId: created.gameId,
      branchId: created.branchId,
      sessionToken: created.sessionToken,
    };

    const error = await expectApiError(
      api.submitMove({
        ...moveRequest(session, 'e2', 'e5'),
      }),
      'illegal-move',
      422,
    );
    expect(error.message).toContain('not legal');
    const state = await api.gameState(session);
    expect(state.history).toEqual([]);
    expect(state.ply).toBe(0);
  });

  it('uses the mock opening move when the human plays Black', async () => {
    const api = new StaticGambitApi();
    const created = await api.createGame({ provider: 'mock', humanColor: 'black' });

    expect(created.humanColor).toBe('black');
    expect(created.turn).toBe('black');
    expect(created.fen).not.toContain('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w');
    const state = await api.gameState({
      gameId: created.gameId,
      branchId: created.branchId,
      sessionToken: created.sessionToken,
    });
    expect(state.history).toHaveLength(1);
    expect(state.turn).toBe('black');
  });

  it('forks a branch from a considered alternative without altering the mainline', async () => {
    const api = new StaticGambitApi();
    const created = await api.createGame({ provider: 'mock', humanColor: 'white' });
    const main = {
      gameId: created.gameId,
      branchId: created.branchId,
      sessionToken: created.sessionToken,
    };
    const moved = await api.submitMove(moveRequest(main, 'e2', 'e4'));
    const alternative = moved.alternatives[0];
    expect(alternative).toBeDefined();

    const forked = await api.branch({
      gameId: main.gameId,
      branchId: main.branchId,
      sessionToken: main.sessionToken,
      moveId: alternative?.id ?? '',
      idempotencyKey: 'branch-test-key-0001',
    });
    expect(forked.branchId).not.toBe(main.branchId);
    expect(forked.history.map((move) => move.san)).toEqual(['e4', alternative?.san]);
    expect(forked.turn).toBe('white');
    expect(forked.modelMove).toBeNull();

    const mainState = await api.gameState(main);
    expect(mainState.history.map((move) => move.san)).toEqual(['e4', 'a5']);

    const branchState = await api.gameState({
      gameId: main.gameId,
      branchId: forked.branchId,
      sessionToken: forked.sessionToken,
    });
    expect(branchState.history.map((move) => move.san)).toEqual(['e4', alternative?.san]);

    // A branch is playable as its own line.
    const next = await api.submitMove({
      ...moveRequest(
        {
          gameId: main.gameId,
          branchId: forked.branchId,
          sessionToken: forked.sessionToken,
        },
        'd2',
        'd4',
      ),
    });
    expect(next.history).toHaveLength(4);
    expect(next.history[2]?.san).toBe('d4');
  });

  it('refuses a branch move the model never considered', async () => {
    const api = new StaticGambitApi();
    const created = await api.createGame({ provider: 'mock', humanColor: 'white' });
    const main = {
      gameId: created.gameId,
      branchId: created.branchId,
      sessionToken: created.sessionToken,
    };
    await api.submitMove(moveRequest(main, 'e2', 'e4'));

    await expectApiError(
      api.branch({
        gameId: main.gameId,
        branchId: main.branchId,
        sessionToken: main.sessionToken,
        moveId: 'a7a5',
        idempotencyKey: 'branch-test-key-0002',
      }),
      'invalid-provider-selection',
      422,
    );
  });

  it('resigns the branch, applies the winner, and refuses a second resignation', async () => {
    const api = new StaticGambitApi();
    const created = await api.createGame({ provider: 'mock', humanColor: 'white' });
    const main = {
      gameId: created.gameId,
      branchId: created.branchId,
      sessionToken: created.sessionToken,
    };

    const resigned = await api.resign(main);
    expect(resigned.status.over).toBe(true);
    expect(resigned.status.result).toBe('black');
    expect(resigned.status.termination).toMatchObject({
      kind: 'resignation',
      winner: 'black',
      automatic: false,
    });

    await expectApiError(api.resign(main), 'game-over', 409);
  });

  it('refuses a move in a finished game', async () => {
    const api = new StaticGambitApi();
    const created = await api.createGame({ provider: 'mock', humanColor: 'white' });
    const main = {
      gameId: created.gameId,
      branchId: created.branchId,
      sessionToken: created.sessionToken,
    };
    await api.resign(main);

    await expectApiError(api.submitMove(moveRequest(main, 'e2', 'e4')), 'game-over', 409);
  });

  it('replays an idempotent move without advancing the game twice and refuses a mismatched retry', async () => {
    const api = new StaticGambitApi();
    const created = await api.createGame({ provider: 'mock', humanColor: 'white' });
    const main = {
      gameId: created.gameId,
      branchId: created.branchId,
      sessionToken: created.sessionToken,
    };
    const request = {
      ...moveRequest(main, 'e2', 'e4'),
      idempotencyKey: 'idempotent-move-key',
    };

    const first = await api.submitMove(request);
    const replay = await api.submitMove(request);
    expect(replay).toEqual(first);
    const state = await api.gameState(main);
    expect(state.history.map((move) => move.san)).toEqual(['e4', 'a5']);

    await expectApiError(
      api.submitMove({
        ...request,
        move: { from: 'd2', to: 'd4' },
      }),
      'conflict',
      409,
    );
  });

  it('namespaces idempotency keys by game so two games never share a cached response', async () => {
    const api = new StaticGambitApi();
    const gameA = await api.createGame({ provider: 'mock', humanColor: 'white' });
    const gameB = await api.createGame({ provider: 'mock', humanColor: 'white' });
    const base = {
      branchId: 'main',
      sessionToken: 'unused-static-token',
      idempotencyKey: 'same-key-in-both-games',
    };

    const movedA = await api.submitMove({
      ...base,
      gameId: gameA.gameId,
      move: { from: 'e2', to: 'e4' },
    });
    const movedB = await api.submitMove({
      ...base,
      gameId: gameB.gameId,
      move: { from: 'd2', to: 'd4' },
    });
    expect(movedA.gameId).toBe(gameA.gameId);
    expect(movedB.gameId).toBe(gameB.gameId);
    expect(movedA.history.map((move) => move.san)).toEqual(['e4', 'a5']);
    expect(movedB.history[0]?.san).toBe('d4');
  });

  it('replays an idempotent branch and refuses a mismatched branch retry', async () => {
    const api = new StaticGambitApi();
    const created = await api.createGame({ provider: 'mock', humanColor: 'white' });
    const main = {
      gameId: created.gameId,
      branchId: created.branchId,
      sessionToken: created.sessionToken,
    };
    const moved = await api.submitMove(moveRequest(main, 'e2', 'e4'));
    const alternative = moved.alternatives[0];
    if (alternative === undefined) {
      throw new Error('expected a mock alternative');
    }
    const request = {
      ...main,
      moveId: alternative.id,
      idempotencyKey: 'idempotent-branch-key',
    };

    const [first, replay] = await Promise.all([api.branch(request), api.branch(request)]);
    expect(replay).toEqual(first);
    expect(replay.branchId).toBe(first.branchId);
    const state = await api.gameState({
      gameId: main.gameId,
      branchId: first.branchId,
      sessionToken: first.sessionToken,
    });
    expect(state.history).toHaveLength(2);

    await expectApiError(
      api.branch({
        ...request,
        moveId: moved.alternatives[1]?.id ?? '',
      }),
      'conflict',
      409,
    );
  });

  it('clears a failed branch idempotency record so the same key can be used correctly later', async () => {
    const api = new StaticGambitApi();
    const created = await api.createGame({ provider: 'mock', humanColor: 'white' });
    const main = {
      gameId: created.gameId,
      branchId: created.branchId,
      sessionToken: created.sessionToken,
    };
    const request = {
      ...main,
      moveId: 'a7a5',
      idempotencyKey: 'retryable-branch-key',
    };

    await expectApiError(api.branch(request), 'invalid-provider-selection', 422);
    const moved = await api.submitMove(moveRequest(main, 'e2', 'e4'));
    const alternative = moved.alternatives[0];
    if (alternative === undefined) {
      throw new Error('expected a mock alternative');
    }
    const forked = await api.branch({ ...request, moveId: alternative.id });
    expect(forked.history.map((move) => move.san)).toEqual(['e4', alternative.san]);
  });
});

describe('the static Jev BYOK path', () => {
  it('offers only legal move identifiers and applies the one Jev chooses', async () => {
    const { calls, fetchImpl } = stubFetch(() =>
      jevAnswer('e7e5', { e7e5: 0.7, c7c5: 0.2, g8f6: 0.05 }),
    );
    const api = new StaticGambitApi({ fetchImpl });

    const created = await api.createGame({
      provider: 'jev',
      humanColor: 'white',
      style: 'aggressive',
      credential: JEV_CREDENTIAL,
    });
    expect(calls).toHaveLength(0);

    const session = {
      gameId: created.gameId,
      branchId: created.branchId,
      sessionToken: created.sessionToken,
    };
    const moved = await api.submitMove(
      moveRequest(session, 'e2', 'e4', { credential: JEV_CREDENTIAL }),
    );

    expect(calls).toHaveLength(1);
    const call = calls[0];
    expect(call?.url).toBe('/api/jev');
    expect((call?.headers as Record<string, string>).authorization).toBe(`Bearer ${TEST_KEY}`);
    expect((call?.headers as Record<string, string>)['content-type']).toBe('application/json');

    const body = call?.body as {
      model: string;
      state: { sideToMove: string; board: string[]; material: unknown };
      questions: {
        move: { type: string; instructions: string; criteria: Record<string, { san: string }> };
      };
    };
    expect(body.model).toBe('jev-latest');
    expect(body.state.sideToMove).toBe('black');
    expect(body.state.board).toHaveLength(8);
    expect(body.questions.move.type).toBe('choice');
    expect(body.questions.move.instructions).toContain('strongest attacking move for Black');
    const offeredIds = Object.keys(body.questions.move.criteria).sort();
    expect(offeredIds).toHaveLength(20);
    expect(offeredIds).toContain('e7e5');
    expect(body.questions.move.criteria.e7e5?.san).toBe('e5');

    expect(moved.history.map((move) => move.san)).toEqual(['e4', 'e5']);
    expect(moved.modelMove?.san).toBe('e5');
    expect(moved.decision).toMatchObject({
      provider: 'jev',
      model: 'jev-test-1',
      selectedId: 'e7e5',
      confidence: 0.7,
      hasProbabilities: true,
      inputTokens: 120,
    });
    expect(moved.alternatives.length).toBe(19);
    expect(moved.alternatives[0]).toMatchObject({ id: 'c7c5', san: 'c5', probability: 0.2 });
    expect(moved.alternatives[1]).toMatchObject({ id: 'g8f6', san: 'Nf6', probability: 0.05 });
  });

  it('offers the opening position when the human plays Black', async () => {
    const { calls, fetchImpl } = stubFetch(() => jevAnswer('e2e4'));
    const api = new StaticGambitApi({ fetchImpl });

    const created = await api.createGame({
      provider: 'jev',
      humanColor: 'black',
      credential: JEV_CREDENTIAL,
    });
    expect(calls).toHaveLength(1);
    const body = calls[0]?.body as {
      state: { sideToMove: string };
      questions: { move: { criteria: Record<string, unknown> } };
    };
    expect(body.state.sideToMove).toBe('white');
    expect(Object.keys(body.questions.move.criteria)).toContain('e2e4');
    expect(created.turn).toBe('black');

    const state = await api.gameState({
      gameId: created.gameId,
      branchId: created.branchId,
      sessionToken: created.sessionToken,
    });
    expect(state.history.map((move) => move.san)).toEqual(['e4']);
  });

  it('fails closed when Jev names a move that was never offered, without committing a move', async () => {
    const { fetchImpl } = stubFetch(() => jevAnswer('e7e4'));
    const api = new StaticGambitApi({ fetchImpl });
    const created = await api.createGame({
      provider: 'jev',
      humanColor: 'white',
      credential: JEV_CREDENTIAL,
    });
    const session = {
      gameId: created.gameId,
      branchId: created.branchId,
      sessionToken: created.sessionToken,
    };

    const error = await expectApiError(
      api.submitMove(moveRequest(session, 'e2', 'e4', { credential: JEV_CREDENTIAL })),
      'invalid-provider-selection',
      502,
    );
    expect(error.message).toContain('not among the legal moves');

    const state = await api.gameState(session);
    expect(state.history).toEqual([]);
  });

  it('maps a provider credential refusal to a safe error that never contains the key', async () => {
    const { fetchImpl } = stubFetch(
      () => new Response('provider said Bearer secret', { status: 403 }),
    );
    const api = new StaticGambitApi({ fetchImpl });
    const created = await api.createGame({
      provider: 'jev',
      humanColor: 'white',
      credential: JEV_CREDENTIAL,
    });
    const session = {
      gameId: created.gameId,
      branchId: created.branchId,
      sessionToken: created.sessionToken,
    };

    const error = await expectApiError(
      api.submitMove(moveRequest(session, 'e2', 'e4', { credential: JEV_CREDENTIAL })),
      'forbidden',
      403,
    );
    expect(error.message).toMatch(/refused the key/i);
    expect(error.message).not.toContain(TEST_KEY);
    expect(error.message).not.toContain('provider said');
    const state = await api.gameState(session);
    expect(state.history).toEqual([]);
  });

  it('refuses malformed provider answers with a safe error', async () => {
    const { fetchImpl } = stubFetch(() => jsonResponse({ answers: { move: { type: 'text' } } }));
    const api = new StaticGambitApi({ fetchImpl });
    const created = await api.createGame({
      provider: 'jev',
      humanColor: 'white',
      credential: JEV_CREDENTIAL,
    });

    const error = await expectApiError(
      api.submitMove(
        moveRequest(
          {
            gameId: created.gameId,
            branchId: created.branchId,
            sessionToken: created.sessionToken,
          },
          'e2',
          'e4',
          { credential: JEV_CREDENTIAL },
        ),
      ),
      'provider-error',
      502,
    );
    expect(error.message).toContain('could not be used');
  });

  it('requires a visitor key for Jev and never stores or echoes it', async () => {
    const { fetchImpl } = stubFetch(() => jevAnswer('e7e5'));
    const api = new StaticGambitApi({ fetchImpl });

    await expectApiError(
      api.createGame({ provider: 'jev', humanColor: 'black' }),
      'provider-not-configured',
      503,
    );
    expect(api.mode).toBe('static');

    const created = await api.createGame({
      provider: 'jev',
      humanColor: 'white',
      credential: JEV_CREDENTIAL,
    });
    const session = {
      gameId: created.gameId,
      branchId: created.branchId,
      sessionToken: created.sessionToken,
    };
    const moved = await api.submitMove(
      moveRequest(session, 'e2', 'e4', { credential: JEV_CREDENTIAL }),
    );
    expect(JSON.stringify(moved)).not.toContain(TEST_KEY);
    expect(JSON.stringify(await api.gameState(session))).not.toContain(TEST_KEY);

    await expectApiError(
      api.submitMove(moveRequest(session, 'd2', 'd4')),
      'provider-not-configured',
      503,
    );
  });

  it('plays a move and replays it idempotently without calling Jev twice', async () => {
    const { calls, fetchImpl } = stubFetch(() => jevAnswer('e7e5'));
    const api = new StaticGambitApi({ fetchImpl });
    const created = await api.createGame({
      provider: 'jev',
      humanColor: 'white',
      credential: JEV_CREDENTIAL,
    });
    const session = {
      gameId: created.gameId,
      branchId: created.branchId,
      sessionToken: created.sessionToken,
    };
    const request = {
      ...moveRequest(session, 'e2', 'e4', { credential: JEV_CREDENTIAL }),
      idempotencyKey: 'jev-idempotent-key',
    };

    const first = await api.submitMove(request);
    const replay = await api.submitMove(request);
    expect(calls).toHaveLength(1);
    expect(replay).toEqual(first);
    const state = await api.gameState(session);
    expect(state.history.map((move) => move.san)).toEqual(['e4', 'e5']);
  });
});
