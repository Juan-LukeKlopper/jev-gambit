/**
 * A game that is over stays over.
 *
 * The end of a game is decided by the rules, not by the client. Once the
 * position is terminal, no further move may be accepted — and no further
 * provider call may be made, because there is nothing left to decide.
 */

import { describe, expect, it } from 'vitest';

import {
  createGame,
  expectErrorBody,
  newIdempotencyKey,
  readGameStateOk,
  sessionOf,
  submitMove,
  submitMoveOk,
} from '../integration/support/api.js';
import { MATE_LINE, lastMoveOf, verifyPlan } from '../integration/support/mock-line.js';
import { withProviderTelemetry } from '../integration/support/telemetry.js';

describe('a game that is over', () => {
  it('accepts no further move', async () => {
    const created = await createGame({ provider: 'mock' });
    const verification = verifyPlan(created.fen, MATE_LINE);
    expect(verification.finalStatus.over).toBe(true);

    let session = sessionOf(created);
    for (const move of MATE_LINE.slice(0, -1)) {
      const response = await submitMoveOk(session, move);
      session = { ...session, sessionToken: response.sessionToken };
    }

    const mate = await submitMoveOk(session, lastMoveOf(MATE_LINE));
    session = { ...session, sessionToken: mate.sessionToken };
    expect(mate.status.over).toBe(true);

    // The game is over. Another move must be refused, and must not cost a
    // provider call.
    const attempt = await withProviderTelemetry(async () =>
      submitMove(session, { from: 'a1', to: 'a2' }, newIdempotencyKey()),
    );

    expectErrorBody(attempt.value, 'game-over', 409);
    expect(attempt.telemetry.providerCalls).toBe(0);
    expect(attempt.telemetry.providerRequestIds.length).toBe(0);

    // The finished game is untouched.
    const state = await readGameStateOk(session);
    expect(state.status.over).toBe(true);
    expect(state.fen).toBe(mate.fen);
    expect(state.history.length).toBe(mate.history.length);
  });
});

describe('a stale move', () => {
  it('is refused when the position has moved on', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);

    const moved = await submitMoveOk(session, { from: 'e2', to: 'e4' });
    const current = { ...session, sessionToken: moved.sessionToken };

    // e2e4 was legal a moment ago. It is not legal now.
    const stale = await submitMove(current, { from: 'e2', to: 'e4' }, newIdempotencyKey());
    expectErrorBody(stale, 'illegal-move', 422);

    // The position the server has is the one it produced, not the one the
    // client remembers.
    const state = await readGameStateOk(current);
    expect(state.fen).toBe(moved.fen);
    expect(state.ply).toBe(moved.ply);
  });
});
