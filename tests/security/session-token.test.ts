/**
 * Forged and replayed session tokens.
 *
 * A session token is a capability: it names one game, one branch and one
 * browser session, and it is signed with the deployment's key. A token that
 * has been altered must be refused — and, crucially, must never be acted
 * upon: a forged request must not move a piece, spend a provider call or
 * change a single byte of the game's state.
 *
 * A token that has been *replayed* — that is, a genuine token the client
 * already holds — is a different matter. The server re-mints the token on
 * every state change, but the **session identifier does not rotate**: it is
 * minted once, when the game is created, and names the browser session for
 * the life of the game. A superseded token therefore still names the same
 * session and still authorises the same game and branch, until it expires.
 *
 * ## Why the identifier does not rotate
 *
 * A rotating identifier made an idempotent retry impossible. A retry carries
 * the token the request carried the first time — which is the token the
 * first attempt superseded. With a rotating identifier the server could not
 * tell "the same request, sent again" from "a revoked session trying to
 * act", and the only way to satisfy both would have been to hand a live
 * token to whoever presented the revoked one. That is a session hijack in
 * all but name.
 *
 * So the identifier is fixed, and what bounds a token is its **scope**: a
 * token for another game, or for another branch of the same game, is
 * refused. Expiry is what retires a captured token.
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
  sessionIdOf,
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

  it('is refused when the signature differs only in base64url padding bits', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);
    const { signature } = parseToken(created.sessionToken);
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const index = alphabet.indexOf(signature.slice(-1));
    const alternative = alphabet.charAt((index ^ 1) & 63);
    const nonCanonical = `${created.sessionToken.slice(0, -1)}${alternative}`;
    expect(nonCanonical).not.toBe(created.sessionToken);

    const state = await readGameState({ ...session, sessionToken: nonCanonical });
    expectErrorBody(state, 'unauthorized', 401);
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
  it('remains valid once the state has moved on: the session identifier does not rotate', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);
    // Captured before the move, so it is the token the move supersedes.
    const stale = snapshotSession(session);

    const moved = await submitMoveOk(session, { from: 'e2', to: 'e4' });

    // The token is re-minted on every state change...
    expect(moved.sessionToken).not.toBe(created.sessionToken);

    // ...but it names the same session. The identifier is fixed for the life
    // of the game, because a rotating identifier made an idempotent retry
    // impossible: the server could not tell "the same request, sent again"
    // from "a revoked session trying to act", and the only way to satisfy
    // both would have been to hand a live token to whoever presented the
    // revoked one.
    expect(sessionIdOf(moved.sessionToken)).toBe(sessionIdOf(created.sessionToken));
    expect(sessionIdOf(stale.sessionToken)).toBe(sessionIdOf(created.sessionToken));

    // So the superseded token still reads the game.
    const state = await readGameStateOk(stale);
    expect(state.ply).toBe(moved.ply);

    // What still bounds a token is its scope. Another game is refused...
    const other = await createGame({ provider: 'mock' });
    const foreign = await readGameState({ ...session, sessionToken: other.sessionToken });
    expectErrorBody(foreign, 'unauthorized', 401);

    // ...and so is another branch of this one.
    const wrongBranch = await readGameState({ ...session, branchId: 'b_some-other-branch' });
    expectErrorBody(wrongBranch, 'unauthorized', 401);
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
    // The server re-mints the session token on every state change, so this
    // token is not current. It is still *the same request*, and the contract
    // is explicit that a completed duplicate must be answered from the
    // record rather than recomputed — otherwise a client whose response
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

  it('re-issues the replay with a token that is current', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);
    const stale = snapshotSession(session);

    const key = newIdempotencyKey();
    const moved = await submitMoveOk(session, { from: 'e2', to: 'e4' }, key);

    // The same request, replayed with the token it superseded.
    const replay = await submitMove(stale, { from: 'e2', to: 'e4' }, key);
    expectStatus(replay, 200);
    const replayed = moveResponseSchema.parse(replay.body);

    // The replayed token names the same session as the original response...
    expect(sessionIdOf(replayed.sessionToken)).toBe(sessionIdOf(moved.sessionToken));

    // ...and it is *current*: a move made with it is accepted, so the client
    // that lost the first response can carry on playing.
    const carried = { ...session, sessionToken: replayed.sessionToken };
    const next = await submitMoveOk(carried, { from: 'd2', to: 'd4' });
    expect(next.ply).toBe(moved.ply + 2);
    expect(next.branchId).toBe(moved.branchId);
  });

  it('does not stop the current token from working, and does not stop the earlier one either', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);
    const stale = snapshotSession(session);

    await submitMoveOk(session, { from: 'e2', to: 'e4' });

    // The earlier token still reads the game...
    const staleState = await readGameStateOk(stale);
    expect(staleState.ply).toBe(2);

    // ...and so does the current one.
    const current = await readGameStateOk(session);
    expect(current.ply).toBe(2);

    // Both name the same session: the identifier does not rotate.
    expect(sessionIdOf(stale.sessionToken)).toBe(sessionIdOf(session.sessionToken));
    expect(sessionIdOf(current.sessionToken)).toBe(sessionIdOf(session.sessionToken));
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
