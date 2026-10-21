/**
 * The server refuses an illegal move and leaves the game untouched.
 *
 * The browser is not trusted to know the rules: the server re-derives the
 * legal move set from its own record and refuses anything else. A refusal
 * must be atomic — the position, the history and the session must all be
 * exactly as they were.
 */

import { describe, expect, it } from 'vitest';

import {
  createGame,
  expectErrorBody,
  readGameStateOk,
  sessionOf,
  submitMove,
} from './support/api.js';

describe('an illegal human move', () => {
  it('is rejected with 422 illegal-move', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);

    // A pawn cannot move three squares.
    const response = await submitMove(session, { from: 'e2', to: 'e5' });
    const error = expectErrorBody(response, 'illegal-move', 422);
    expect(error.error.message.length).toBeGreaterThan(0);
    expect(error.error.requestId.length).toBeGreaterThan(0);
  });

  it('is rejected when the piece is not the one that is moving', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);

    // It is White's turn; Black's pawn cannot move.
    const response = await submitMove(session, { from: 'e7', to: 'e5' });
    expectErrorBody(response, 'illegal-move', 422);
  });

  it('is rejected when the path is blocked', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);

    // The rook on a1 cannot reach a4: its own pawn is in the way.
    const response = await submitMove(session, { from: 'a1', to: 'a4' });
    expectErrorBody(response, 'illegal-move', 422);
  });

  it('leaves the game exactly as it was', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);

    const before = await readGameStateOk(session);
    const rejected = await submitMove(session, { from: 'e2', to: 'e5' });
    expectErrorBody(rejected, 'illegal-move', 422);

    const after = await readGameStateOk(session);
    expect(after.fen).toBe(before.fen);
    expect(after.ply).toBe(before.ply);
    expect(after.turn).toBe(before.turn);
    expect(after.history.length).toBe(before.history.length);
    expect(after.status).toEqual(before.status);
    expect([...after.legalMoves.map((move) => move.id)].sort()).toEqual(
      [...before.legalMoves.map((move) => move.id)].sort(),
    );
  });

  it('leaves the session usable afterwards', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);

    const rejected = await submitMove(session, { from: 'e2', to: 'e5' });
    expectErrorBody(rejected, 'illegal-move', 422);

    // The session was not rotated by a refusal, so it still works.
    const state = await readGameStateOk(session);
    expect(state.ply).toBe(0);
  });
});
