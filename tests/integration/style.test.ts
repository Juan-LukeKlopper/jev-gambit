/**
 * Play style over the real HTTP API.
 *
 * A style is chosen when a game is created (defaulting to `balanced`), is
 * persisted on the authoritative game state, and is carried by every create,
 * state, move, branch and resign response. The contract schema is strict:
 * only the three named styles are accepted and unknown fields are refused.
 */

import { describe, expect, it } from 'vitest';

import {
  gameStateResponseSchema,
  JEV_STYLES,
  type CreateGameResponse,
  type JevStyle,
} from '@jevs-gambit/contracts';

import {
  callApi,
  createGame,
  expectErrorBody,
  expectStatus,
  jsonRequest,
  newIdempotencyKey,
  readGameStateOk,
  sessionOf,
  submitBranchOk,
  submitMoveOk,
} from './support/api.js';

/** Creates a game with an explicit style through the raw API. */
async function createWithStyle(style: JevStyle): Promise<CreateGameResponse> {
  const response = await callApi(
    '/api/game',
    jsonRequest(
      'POST',
      { provider: 'mock', humanColor: 'white', style },
      { Cookie: `__jg_visitor=${crypto.randomUUID()}` },
    ),
  );
  expectStatus(response, 200);
  return response.body as CreateGameResponse;
}

async function resign(
  session: ReturnType<typeof sessionOf>,
): Promise<ReturnType<typeof gameStateResponseSchema.parse>> {
  const response = await callApi(
    '/api/resign',
    jsonRequest('POST', {
      gameId: session.gameId,
      branchId: session.branchId,
      sessionToken: session.sessionToken,
    }),
  );
  expectStatus(response, 200);
  return gameStateResponseSchema.parse(response.body);
}

describe('a game created with a style', () => {
  for (const style of JEV_STYLES) {
    it(`carries ${style} through create, move, branch, state and resign`, async () => {
      const created = await createWithStyle(style);
      expect(created.style).toBe(style);
      const session = sessionOf(created);

      const stateBefore = await readGameStateOk(session);
      expect(stateBefore.style).toBe(style);

      const moved = await submitMoveOk(session, { from: 'e2', to: 'e4' });
      expect(moved.style).toBe(style);
      const alternative = moved.alternatives[0];
      expect(alternative).toBeDefined();
      if (alternative === undefined) {
        return;
      }

      const stateAfterMove = await readGameStateOk(session);
      expect(stateAfterMove.style).toBe(style);

      const branch = await submitBranchOk(session, alternative.id);
      expect(branch.style).toBe(style);

      const branchState = await readGameStateOk(session);
      expect(branchState.style).toBe(style);
      expect(branchState.branchId).toBe(branch.branchId);

      const resigned = await resign(session);
      expect(resigned.style).toBe(style);
      expect(resigned.status.termination?.kind).toBe('resignation');
    });
  }

  it('persists the style across the opening model move when the human is Black', async () => {
    const created = await createGame({
      provider: 'mock',
      humanColor: 'black',
      style: 'aggressive',
    });

    expect(created.style).toBe('aggressive');
    expect(created.turn).toBe('black');

    const session = sessionOf(created);
    const state = await readGameStateOk(session);
    expect(state.style).toBe('aggressive');
    expect(state.history).toHaveLength(1);
    expect(state.turn).toBe('black');
  });
});

describe('a game created without a style', () => {
  it('defaults to balanced on every response', async () => {
    const created = await createGame({ provider: 'mock' });
    expect(created.style).toBe('balanced');
    const session = sessionOf(created);

    expect((await readGameStateOk(session)).style).toBe('balanced');

    const moved = await submitMoveOk(session, { from: 'e2', to: 'e4' });
    expect(moved.style).toBe('balanced');
    const alternative = moved.alternatives[0];
    expect(alternative).toBeDefined();
    if (alternative === undefined) {
      return;
    }

    const branch = await submitBranchOk(session, alternative.id);
    expect(branch.style).toBe('balanced');

    const resigned = await resign(session);
    expect(resigned.style).toBe('balanced');
  });
});

describe('the strict style contract', () => {
  it('refuses an unknown style', async () => {
    const response = await callApi(
      '/api/game',
      jsonRequest('POST', {
        provider: 'mock',
        humanColor: 'white',
        style: 'reckless',
      }),
    );
    expectErrorBody(response, 'bad-request', 400);
  });

  it('refuses a non-string style', async () => {
    const response = await callApi(
      '/api/game',
      jsonRequest('POST', {
        provider: 'mock',
        humanColor: 'white',
        style: 2,
      }),
    );
    expectErrorBody(response, 'bad-request', 400);
  });

  it('refuses a create request that carries an unknown field beside a valid style', async () => {
    const response = await callApi(
      '/api/game',
      jsonRequest('POST', {
        provider: 'mock',
        humanColor: 'white',
        style: 'balanced',
        tactics: 'sacrifice',
      }),
    );
    expectErrorBody(response, 'bad-request', 400);
  });

  it('refuses an invalid move request before any provider is called', async () => {
    const created = await createGame({ provider: 'mock', style: 'defensive' });
    const session = sessionOf(created);
    const response = await callApi(
      '/api/move',
      jsonRequest('POST', {
        gameId: session.gameId,
        branchId: session.branchId,
        sessionToken: session.sessionToken,
        move: { from: 'e2', to: 'e4' },
        idempotencyKey: newIdempotencyKey(),
        style: 'aggressive',
      }),
    );
    expectErrorBody(response, 'bad-request', 400);
    expect((await readGameStateOk(session)).ply).toBe(0);
  });
});
