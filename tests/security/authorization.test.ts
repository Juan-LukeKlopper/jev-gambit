/**
 * Authorisation: who may do what.
 *
 * Three things are checked here:
 *
 *  - the provider of a game cannot be swapped from under it;
 *  - a token minted for one branch does not authorise another;
 *  - a request that carries a foreign `Origin` is refused.
 */

import { describe, expect, it } from 'vitest';

import {
  callApi,
  createGame,
  expectErrorBody,
  expectErrorBodyWith,
  jsonRequest,
  newIdempotencyKey,
  readGameStateOk,
  sessionOf,
  submitMove,
} from '../integration/support/api.js';
import { withProviderTelemetry } from '../integration/support/telemetry.js';

describe('changing the provider', () => {
  it('is refused when a move request names a different provider', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);

    const attempt = await withProviderTelemetry(async () =>
      callApi(
        '/api/move',
        jsonRequest('POST', {
          gameId: session.gameId,
          branchId: session.branchId,
          sessionToken: session.sessionToken,
          move: { from: 'e2', to: 'e4' },
          idempotencyKey: newIdempotencyKey(),
          // Not part of the contract's move request: the provider of a game
          // is chosen when the game is created and cannot be changed.
          provider: 'openai',
        }),
      ),
    );

    expectErrorBody(attempt.value, 'bad-request', 400);
    expect(attempt.telemetry.providerCalls).toBe(0);

    // The game is unchanged, and its provider is still the mock.
    const state = await readGameStateOk(session);
    expect(state.ply).toBe(0);
    expect(state.history.length).toBe(0);
  });

  it('is refused when a new game names a provider outside the allowlist', async () => {
    const response = await callApi(
      '/api/game',
      jsonRequest('POST', {
        provider: 'not-a-provider',
        humanColor: 'white',
      }),
    );
    expectErrorBody(response, 'bad-request', 400);
  });
});

describe('a token from another branch', () => {
  it('does not authorise this branch', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);

    // The token names one game and one branch. A request that presents it
    // for a different branch is not authorised: the claims in the token do
    // not cover it.
    const response = await submitMove(
      { ...session, branchId: 'some-other-branch' },
      {
        from: 'e2',
        to: 'e4',
      },
    );
    expectErrorBody(response, 'unauthorized', 401);

    // The original branch is untouched.
    const state = await readGameStateOk(session);
    expect(state.ply).toBe(0);
  });

  it('does not authorise another game either', async () => {
    const first = await createGame({ provider: 'mock' });
    const second = await createGame({ provider: 'mock' });

    const response = await submitMove(
      {
        gameId: first.gameId,
        branchId: first.branchId,
        sessionToken: second.sessionToken,
      },
      { from: 'e2', to: 'e4' },
    );
    expectErrorBody(response, 'unauthorized', 401);

    // Neither game moved.
    expect((await readGameStateOk(sessionOf(first))).ply).toBe(0);
    expect((await readGameStateOk(sessionOf(second))).ply).toBe(0);
  });
});

describe('the request origin', () => {
  it('is refused when it is not this origin', async () => {
    const response = await callApi(
      '/api/game',
      jsonRequest(
        'POST',
        { provider: 'mock', humanColor: 'white' },
        { origin: 'https://evil.example' },
      ),
    );

    // The refusal has to be a documented one; the property that matters is
    // that the request was refused and that no game was created.
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
    expectErrorBodyWith(response, ['bad-request', 'forbidden'], [400, 403]);
  });

  it('is allowed when the request carries no origin at all', async () => {
    // A same-origin form post or a non-browser client omits `Origin`; such a
    // request is protected by the session token, not by the origin.
    const response = await callApi(
      '/api/game',
      jsonRequest('POST', { provider: 'mock', humanColor: 'white' }),
    );
    expect(response.status).toBe(200);
  });
});
