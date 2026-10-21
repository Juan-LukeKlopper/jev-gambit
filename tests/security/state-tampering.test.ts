/**
 * The client cannot tell the server what the position is.
 *
 * The server owns the rules and rebuilds the position from its own record.
 * A request that tries to supply a position, a history or a legal move set
 * is therefore either refused by the strict schema or ignored — and either
 * way it must not change what the server believes.
 */

import { describe, expect, it } from 'vitest';

import {
  callApi,
  createGame,
  expectErrorBody,
  jsonRequest,
  newIdempotencyKey,
  readGameStateOk,
  sessionOf,
} from '../integration/support/api.js';
import { withProviderTelemetry } from '../integration/support/telemetry.js';

describe('a request that tries to set the position', () => {
  it('is refused, and the position does not change', async () => {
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
          // A position the client would like the server to adopt.
          fen: '8/8/8/8/8/8/4K3/7k w - - 0 1',
          history: [{ id: 'e2e4', san: 'e4', from: 'e2', to: 'e4' }],
          legalMoves: [{ id: 'e2e4', san: 'e4', from: 'e2', to: 'e4', piece: 'p' }],
        }),
      ),
    );

    expectErrorBody(attempt.value, 'bad-request', 400);
    expect(attempt.telemetry.providerCalls).toBe(0);

    const state = await readGameStateOk(session);
    expect(state.fen).toBe(created.fen);
    expect(state.ply).toBe(0);
    expect(state.history.length).toBe(0);
    expect([...state.legalMoves.map((move) => move.id)].sort()).toEqual(
      [...created.legalMoves.map((move) => move.id)].sort(),
    );
  });

  it('is refused when a new game carries a position', async () => {
    const response = await callApi(
      '/api/game',
      jsonRequest('POST', {
        provider: 'mock',
        humanColor: 'white',
        fen: '8/8/8/8/8/8/4K3/7k w - - 0 1',
      }),
    );
    expectErrorBody(response, 'bad-request', 400);
  });
});
