/**
 * The session token: re-issued on every state change, scoped to one game and
 * one branch.
 *
 * Two things are separate, and confusing them is what made an earlier design
 * of this file wrong:
 *
 *  - The **session identifier** does not rotate. It is minted once, when the
 *    game is created, and names the browser session for the life of the
 *    game.
 *  - The **token** is re-minted on every response, so an active session
 *    stays alive and an abandoned one expires.
 *
 * A token that has been superseded — one a move has already replaced — is
 * therefore *not* refused: it still names the same session, and it still
 * authorises the same game and the same branch, until it expires.
 *
 * What actually bounds a token is its **scope**. A token for another game, or
 * for another branch of the same game, is refused: those are the properties
 * this file pins down.
 */

import { describe, expect, it } from 'vitest';

import {
  createGame,
  expectErrorBody,
  readGameState,
  readGameStateOk,
  sessionOf,
  snapshotSession,
  submitBranchOk,
  submitMove,
  submitMoveOk,
} from './support/api.js';
import { readTokenClaims, sessionIdOf } from './support/session-token.js';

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

  it('keeps the superseded token usable: the session identifier does not rotate', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);
    // Captured before the move, so it is the token the move supersedes.
    const stale = snapshotSession(session);

    const moved = await submitMoveOk(session, { from: 'e2', to: 'e4' });

    // The token is re-issued on every state change...
    expect(moved.sessionToken).not.toBe(created.sessionToken);

    // ...but it names the *same* session, because the identifier is fixed for
    // the life of the game.
    expect(sessionIdOf(moved.sessionToken)).toBe(sessionIdOf(created.sessionToken));

    // The superseded token names that same session too.
    expect(sessionIdOf(stale.sessionToken)).toBe(sessionIdOf(created.sessionToken));

    // So it still authorises the game: it reads the state...
    const staleState = await readGameStateOk(stale);
    expect(staleState.ply).toBe(moved.ply);
    expect(staleState.fen).toBe(moved.fen);

    // ...and it can still play. The re-issue keeps an active session alive;
    // it does not lock out a client that missed a response.
    const staleMove = await submitMoveOk(stale, { from: 'd2', to: 'd4' });
    expect(staleMove.ply).toBe(moved.ply + 2);
    expect(sessionIdOf(staleMove.sessionToken)).toBe(sessionIdOf(created.sessionToken));
  });

  it('keeps a token that was superseded two moves ago usable', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);
    const stale = snapshotSession(session);

    const first = await submitMoveOk(session, { from: 'e2', to: 'e4' });
    expect(first.sessionToken).not.toBe(created.sessionToken);
    const second = await submitMoveOk(session, { from: 'd2', to: 'd4' });
    expect(second.sessionToken).not.toBe(first.sessionToken);

    // Every token for this game names the same session, however old it is.
    expect(sessionIdOf(first.sessionToken)).toBe(sessionIdOf(created.sessionToken));
    expect(sessionIdOf(second.sessionToken)).toBe(sessionIdOf(created.sessionToken));
    expect(sessionIdOf(stale.sessionToken)).toBe(sessionIdOf(created.sessionToken));

    // The oldest token still reads the game, and sees where it stands.
    const staleState = await readGameStateOk(stale);
    expect(staleState.ply).toBe(second.ply);
    expect(staleState.fen).toBe(second.fen);

    const state = await readGameStateOk(session);
    expect(state.ply).toBe(second.ply);
  });

  it('refuses a token that belongs to another game', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);
    const other = await createGame({ provider: 'mock' });

    // A token that is valid, and signed by this deployment, but for a
    // different game. The session identifier does not help it: the game it
    // names is not this one.
    const state = await readGameState({ ...session, sessionToken: other.sessionToken });
    expectErrorBody(state, 'unauthorized', 401);

    const move = await submitMove(
      { ...session, sessionToken: other.sessionToken },
      { from: 'e2', to: 'e4' },
    );
    expectErrorBody(move, 'unauthorized', 401);

    // Neither game changed.
    const own = await readGameStateOk(session);
    expect(own.ply).toBe(0);
    expect(own.history.length).toBe(0);

    const otherState = await readGameStateOk(sessionOf(other));
    expect(otherState.ply).toBe(0);
    expect(otherState.history.length).toBe(0);
  });

  it('refuses a token that is scoped to another branch', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);

    const move = await submitMoveOk(session, { from: 'e2', to: 'e4' });
    const alternative = move.alternatives[0];
    if (alternative === undefined) {
      throw new Error('the model recorded no alternatives');
    }

    // The token the client holds is scoped to the mainline.
    const mainToken = session.sessionToken;
    expect(readTokenClaims(mainToken).branchId).toBe('main');

    // A branch is a line of its own, and the token it hands back is scoped
    // to that branch.
    const branch = await submitBranchOk(session, alternative.id);
    expect(readTokenClaims(branch.sessionToken).branchId).toBe(branch.branchId);

    // A token scoped to `main` does not open another branch of the same
    // game.
    const state = await readGameState({
      ...session,
      branchId: branch.branchId,
      sessionToken: mainToken,
    });
    expectErrorBody(state, 'unauthorized', 401);

    const moveOnBranch = await submitMove(
      { ...session, branchId: branch.branchId, sessionToken: mainToken },
      { from: 'e2', to: 'e4' },
    );
    expectErrorBody(moveOnBranch, 'unauthorized', 401);

    // And the branch's own token does not open the mainline.
    const mainline = await readGameState({
      ...session,
      branchId: 'main',
      sessionToken: branch.sessionToken,
    });
    expectErrorBody(mainline, 'unauthorized', 401);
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
