/**
 * The session token is rotated on every state change, and the old one stops
 * working.
 *
 * A session token is a capability: it names one game, one branch and one
 * browser session, and it is signed. Rotating it on every state change means
 * a token that leaks is only useful until the next move — the holder cannot
 * keep using a captured token to keep playing.
 */

import { describe, expect, it } from 'vitest';

import {
  createGame,
  expectErrorBody,
  readGameState,
  readGameStateOk,
  sessionOf,
  snapshotSession,
  submitMove,
  submitMoveOk,
} from './support/api.js';

describe('session token rotation', () => {
  it('issues a new token when the game is created', async () => {
    const first = await createGame({ provider: 'mock' });
    const second = await createGame({ provider: 'mock' });
    expect(second.sessionToken).not.toBe(first.sessionToken);
  });

  it('rotates the token on every state change', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);

    const first = await submitMoveOk(session, { from: 'e2', to: 'e4' });
    expect(first.sessionToken).not.toBe(created.sessionToken);

    // `session` now holds the newest token, the way a client would.
    const second = await submitMoveOk(session, { from: 'd2', to: 'd4' });
    expect(second.sessionToken).not.toBe(first.sessionToken);
    expect(second.sessionToken).not.toBe(created.sessionToken);
  });

  it('refuses the superseded token', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);
    // Captured before the move, so it is the token the move supersedes.
    const stale = snapshotSession(session);

    const moved = await submitMoveOk(session, { from: 'e2', to: 'e4' });
    expect(moved.sessionToken).not.toBe(created.sessionToken);

    // The token the game was created with no longer authorises anything.
    const staleState = await readGameState(stale);
    expectErrorBody(staleState, 'unauthorized', 401);

    const staleMove = await submitMove(stale, { from: 'd2', to: 'd4' });
    expectErrorBody(staleMove, 'unauthorized', 401);
  });

  it('refuses a token that was superseded two moves ago', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);
    const stale = snapshotSession(session);

    const first = await submitMoveOk(session, { from: 'e2', to: 'e4' });
    expect(first.sessionToken).not.toBe(created.sessionToken);
    const second = await submitMoveOk(session, { from: 'd2', to: 'd4' });

    const staleState = await readGameState(stale);
    expectErrorBody(staleState, 'unauthorized', 401);

    const state = await readGameStateOk(session);
    expect(state.ply).toBe(second.ply);
  });

  it('keeps the token usable across reads', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);

    const state = await readGameStateOk(session);
    // Reading the state does not break the session: the token that came
    // back still works.
    const again = await readGameStateOk({ ...session, sessionToken: state.sessionToken });
    expect(again.ply).toBe(state.ply);
    expect(again.fen).toBe(state.fen);
  });
});
