/**
 * The branch endpoint is an attack surface of its own.
 *
 * Branching creates a new line of play from the game's own record, and it
 * is reachable by anyone who holds a token for the game. Three properties
 * matter:
 *
 *  - only a token that owns the game, and is scoped to the branch being
 *    branched from, may create a branch;
 *  - the *client* never dictates the line: a branch is built from the
 *    alternatives the model recorded, and a request that carries its own
 *    moves is refused by the strict schema;
 *  - a client cannot make the deployment pay by branching: the distribution
 *    is already on disk, so a branch costs no inference at all.
 */

import { describe, expect, it } from 'vitest';

import {
  callApi,
  createGame,
  expectErrorBody,
  jsonRequest,
  newIdempotencyKey,
  readGameState,
  readGameStateOk,
  sessionOf,
  submitBranch,
  submitMoveOk,
} from '../integration/support/api.js';
import type { Alternative, MoveResponse } from '@jevs-gambit/contracts';
import { withProviderTelemetry } from '../integration/support/telemetry.js';

/** The first alternative the model recorded. */
function firstAlternative(alternatives: readonly Alternative[]): Alternative {
  const alternative = alternatives[0];
  if (alternative === undefined) {
    throw new Error('the model recorded no alternatives');
  }
  return alternative;
}

/** The identifiers of a line of moves, oldest first. */
function moveIds(moves: readonly { readonly id: string }[]): string[] {
  return moves.map((move) => move.id);
}

/** A game with one move played, so the model has recorded a decision. */
async function gameWithDecision(): Promise<{
  readonly session: ReturnType<typeof sessionOf>;
  readonly move: MoveResponse;
  readonly alternative: Alternative;
}> {
  const created = await createGame({ provider: 'mock' });
  const session = sessionOf(created);
  const move = await submitMoveOk(session, { from: 'e2', to: 'e4' });
  return { session, move, alternative: firstAlternative(move.alternatives) };
}

describe('a branch request from a token that does not own the game', () => {
  it('is refused when the token belongs to another game', async () => {
    const { session, alternative } = await gameWithDecision();
    const other = await createGame({ provider: 'mock' });

    const attempt = await withProviderTelemetry(async () =>
      callApi(
        '/api/branch',
        jsonRequest('POST', {
          gameId: session.gameId,
          branchId: session.branchId,
          // A token that is valid, and signed, but for a different game.
          sessionToken: other.sessionToken,
          moveId: alternative.id,
          idempotencyKey: newIdempotencyKey(),
        }),
      ),
    );

    expectErrorBody(attempt.value, 'unauthorized', 401);
    expect(attempt.telemetry.providerCalls).toBe(0);

    // The game that was targeted did not change, and the game the token
    // belongs to did not either.
    const state = await readGameStateOk(session);
    expect(state.ply).toBe(2);
    expect(state.history.length).toBe(2);

    const otherState = await readGameStateOk(sessionOf(other));
    expect(otherState.ply).toBe(0);
    expect(otherState.history.length).toBe(0);
  });

  it('is refused when the token is scoped to another branch', async () => {
    const { session, alternative } = await gameWithDecision();

    const attempt = await withProviderTelemetry(async () =>
      callApi(
        '/api/branch',
        jsonRequest('POST', {
          gameId: session.gameId,
          // The token names `main`; the request names a branch it does not.
          branchId: 'some-other-branch',
          sessionToken: session.sessionToken,
          moveId: alternative.id,
          idempotencyKey: newIdempotencyKey(),
        }),
      ),
    );

    expectErrorBody(attempt.value, 'unauthorized', 401);
    expect(attempt.telemetry.providerCalls).toBe(0);

    const state = await readGameStateOk(session);
    expect(state.ply).toBe(2);
    expect(state.history.length).toBe(2);
  });
});

describe('a branch request that tries to dictate the line', () => {
  it('is refused by the strict schema', async () => {
    const { session, alternative } = await gameWithDecision();

    const attempt = await withProviderTelemetry(async () =>
      callApi(
        '/api/branch',
        jsonRequest('POST', {
          gameId: session.gameId,
          branchId: session.branchId,
          sessionToken: session.sessionToken,
          moveId: alternative.id,
          idempotencyKey: newIdempotencyKey(),
          // A line of its own, which the client would like the server to
          // adopt. The server owns the line: a branch is built from the
          // alternatives the model recorded.
          moves: [
            { from: 'e2', to: 'e4' },
            { from: 'a7', to: 'a5' },
          ],
          fen: 'rnbqkbnr/1ppppppp/8/p7/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2',
        }),
      ),
    );

    expectErrorBody(attempt.value, 'bad-request', 400);
    expect(attempt.telemetry.providerCalls).toBe(0);

    // Nothing was created and nothing moved.
    const state = await readGameStateOk(session);
    expect(state.ply).toBe(2);
    expect(state.history.length).toBe(2);
  });
});

describe('a branch request for a move the model never considered', () => {
  it('creates nothing', async () => {
    const { session, move } = await gameWithDecision();

    const attempt = await withProviderTelemetry(async () =>
      submitBranch(session, 'a1a8', newIdempotencyKey()),
    );

    expectErrorBody(attempt.value, 'invalid-provider-selection', 422);
    expect(attempt.telemetry.providerCalls).toBe(0);

    // The mainline is exactly where it was.
    const modelMove = move.modelMove;
    if (modelMove === null) {
      throw new Error('the model did not move');
    }
    const state = await readGameStateOk(session);
    expect(state.ply).toBe(2);
    expect(moveIds(state.history)).toEqual([move.humanMove.id, modelMove.id]);
  });
});

describe('a client that branches repeatedly', () => {
  it('cannot make the deployment pay for it', async () => {
    const { session, alternative } = await gameWithDecision();

    // Ten branch requests, each of which would be free.
    const attempt = await withProviderTelemetry(async () => {
      const responses = [];
      for (let index = 0; index < 10; index += 1) {
        responses.push(await submitBranch(session, alternative.id, newIdempotencyKey()));
      }
      return responses;
    });

    // The first one succeeds; the rest are refused, because the session has
    // moved on to the branch the first one created.
    expect(attempt.value[0]?.status).toBe(200);
    for (const response of attempt.value.slice(1)) {
      expect(response.status).toBeGreaterThanOrEqual(400);
    }

    // Nothing was spent, and nothing was called.
    expect(attempt.telemetry.providerCalls).toBe(0);
    expect(attempt.telemetry.providerRequestIds).toEqual([]);
    expect(attempt.telemetry.providerOutboundCalls).toBe(0);

    // And the game is still the game it was.
    const state = await readGameState(session);
    expect(state.status).toBe(200);
  });
});
