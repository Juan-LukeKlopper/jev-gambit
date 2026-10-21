/**
 * A terminal position ends the game, and ends it without asking a model.
 *
 * Once the game is over there is nothing to decide: the server must report
 * the result and must not spend a provider call finding out what to do next.
 *
 * The position is reached by playing a line the deterministic mock provider
 * produces. The line is re-simulated before it is used, so a change in the
 * provider or in the rules is caught rather than quietly invalidating the
 * test.
 */

import { describe, expect, it } from 'vitest';

import { createGame, readGameStateOk, sessionOf, submitMoveOk } from './support/api.js';
import { MATE_LINE, lastMoveOf, verifyPlan } from './support/mock-line.js';
import { withProviderTelemetry } from './support/telemetry.js';

describe('a terminal position', () => {
  it('ends the game on the mating move, without consulting a model', async () => {
    const created = await createGame({ provider: 'mock' });

    // The plan is re-simulated first: it has to be a real mating line.
    const verification = verifyPlan(created.fen, MATE_LINE);
    expect(verification.finalStatus.over).toBe(true);
    expect(verification.finalStatus.termination?.kind).toBe('checkmate');
    expect(verification.finalStatus.result).toBe('white');

    const setup = MATE_LINE.slice(0, -1);
    const matingMove = lastMoveOf(MATE_LINE);

    let session = sessionOf(created);

    // Every turn before the last one: the model is asked, and it answers.
    for (const [index, move] of setup.entries()) {
      const attempt = await withProviderTelemetry(async () => submitMoveOk(session, move));
      session = { ...session, sessionToken: attempt.value.sessionToken };

      expect(attempt.telemetry.providerCalls).toBeGreaterThanOrEqual(1);
      expect(attempt.value.modelMove).not.toBeNull();
      expect(attempt.value.modelMove?.id).toBe(verification.modelReplies[index]);
    }

    // The mating move: the model must not be asked at all.
    const last = await withProviderTelemetry(async () => submitMoveOk(session, matingMove));
    session = { ...session, sessionToken: last.value.sessionToken };

    expect(last.telemetry.providerCalls).toBe(0);
    expect(last.telemetry.providerRequestIds.length).toBe(0);

    const final = last.value;

    // The game is over, and it says so.
    expect(final.status.over).toBe(true);
    expect(final.status.result).toBe('white');
    expect(final.status.termination?.kind).toBe('checkmate');
    expect(final.status.termination?.automatic).toBe(true);

    // There is no model move, because there was no model.
    expect(final.modelMove).toBeNull();
    expect(final.decision).toBeNull();
    expect(final.alternatives).toEqual([]);

    // The history holds five human moves and four model replies.
    const expectedHistoryLength = MATE_LINE.length * 2 - 1;
    expect(final.history.length).toBe(expectedHistoryLength);
    expect(final.ply).toBe(final.history.length);

    // And the server agrees when the state is read back.
    const state = await readGameStateOk(session);
    expect(state.status.over).toBe(true);
    expect(state.status.termination?.kind).toBe('checkmate');
    expect(state.fen).toBe(final.fen);
    expect(state.history.map((played) => played.id)).toEqual(
      final.history.map((played) => played.id),
    );
  });
});
