/**
 * Forged and replayed session tokens.
 *
 * A session token is a capability: it names one game, one branch and one
 * browser session, and it is signed with the deployment's key. A token that
 * has been altered must be refused — and, crucially, must never be acted
 * upon: a forged request must not move a piece, spend a provider call or
 * change a single byte of the game's state.
 *
 * The token that a game was created with stops being valid as soon as the
 * state changes, so a captured token is only useful until the next move.
 */

import { describe, expect, it } from 'vitest';

import {
  createGame,
  expectErrorBody,
  expectStatus,
  newIdempotencyKey,
  readGameState,
  readGameStateOk,
  sessionOf,
  snapshotSession,
  submitMove,
  submitMoveOk,
} from '../integration/support/api.js';
import { moveResponseSchema } from '@jevs-gambit/contracts';
import {
  forgeGarbage,
  forgeKeyId,
  forgePayload,
  forgeSignature,
  parseToken,
} from '../integration/support/session-token.js';
import { withProviderTelemetry } from '../integration/support/telemetry.js';

describe('a forged session token', () => {
  it('is refused when the signature has been altered', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);
    const forged = forgeSignature(created.sessionToken);
    expect(forged).not.toBe(created.sessionToken);

    const state = await readGameState({ ...session, sessionToken: forged });
    expectErrorBody(state, 'unauthorized', 401);

    const move = await submitMove({ ...session, sessionToken: forged }, { from: 'e2', to: 'e4' });
    expectErrorBody(move, 'unauthorized', 401);
  });

  it('is refused when the claims have been altered', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);
    const forged = forgePayload(created.sessionToken);

    const state = await readGameState({ ...session, sessionToken: forged });
    expectErrorBody(state, 'unauthorized', 401);

    const move = await submitMove({ ...session, sessionToken: forged }, { from: 'e2', to: 'e4' });
    expectErrorBody(move, 'unauthorized', 401);
  });

  it('is refused when the key identifier names a key this deployment does not have', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);
    const forged = forgeKeyId(created.sessionToken);

    const state = await readGameState({ ...session, sessionToken: forged });
    expectErrorBody(state, 'unauthorized', 401);
  });

  it('is refused when it is not a token at all', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);

    const state = await readGameState({ ...session, sessionToken: forgeGarbage() });
    expectErrorBody(state, 'unauthorized', 401);
  });

  it('is never acted upon', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);

    const attempt = await withProviderTelemetry(async () =>
      submitMove(
        { ...session, sessionToken: forgeSignature(created.sessionToken) },
        {
          from: 'e2',
          to: 'e4',
        },
      ),
    );

    expect(attempt.value.status).toBeGreaterThanOrEqual(400);
    expect(attempt.telemetry.providerCalls).toBe(0);
    expect(attempt.telemetry.providerRequestIds.length).toBe(0);

    // The game did not move.
    const state = await readGameStateOk(session);
    expect(state.ply).toBe(0);
    expect(state.history.length).toBe(0);
    expect(state.fen).toBe(created.fen);
  });
});

describe('a replayed session token', () => {
  it('is refused once the state has moved on', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);
    // Captured before the move, so it is the token the move supersedes.
    const stale = snapshotSession(session);

    const moved = await submitMoveOk(session, { from: 'e2', to: 'e4' });
    expect(moved.sessionToken).not.toBe(created.sessionToken);

    // The token the game was created with is now a replay of an old one.
    const state = await readGameState(stale);
    expectErrorBody(state, 'unauthorized', 401);
  });

  it('is answered from the record when it replays the move it superseded', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);
    const stale = snapshotSession(session);

    const key = newIdempotencyKey();
    const moved = await submitMoveOk(session, { from: 'e2', to: 'e4' }, key);
    expect(moved.sessionToken).not.toBe(created.sessionToken);

    // The very same request, replayed with the token it superseded.
    //
    // The server rotates the session token on every state change, so this
    // token is no longer current. It is still *the same request*, and the
    // contract is explicit that a completed duplicate must be answered from
    // the record rather than recomputed — otherwise a client whose response
    // was lost in transit would be locked out of a game it had already
    // played. The replay carries a current token, and no second decision is
    // taken.
    const replay = await submitMove(stale, { from: 'e2', to: 'e4' }, key);
    expectStatus(replay, 200);

    const replayed = moveResponseSchema.parse(replay.body);
    expect(replayed.ply).toBe(moved.ply);
    expect(replayed.fen).toBe(moved.fen);
    expect(replayed.modelMove?.id).toBe(moved.modelMove?.id);

    // The game still stands where it stood: the replay did not move it.
    const state = await readGameStateOk(session);
    expect(state.ply).toBe(moved.ply);
    expect(state.history.length).toBe(moved.history.length);
  });

  it('does not stop the current token from working', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);
    const stale = snapshotSession(session);

    await submitMoveOk(session, { from: 'e2', to: 'e4' });

    const staleState = await readGameState(stale);
    expectErrorBody(staleState, 'unauthorized', 401);

    const current = await readGameStateOk(session);
    expect(current.ply).toBe(2);
  });
});

describe('the shape of a session token', () => {
  it('is versioned and names the key that signed it', async () => {
    const created = await createGame({ provider: 'mock' });
    const parts = parseToken(created.sessionToken);
    expect(parts.version).toBe('v1');
    expect(parts.keyId.length).toBeGreaterThan(0);
    expect(parts.payload.length).toBeGreaterThan(0);
    expect(parts.signature.length).toBeGreaterThan(0);
  });
});
