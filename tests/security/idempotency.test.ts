/**
 * Idempotency: one request, one decision.
 *
 * A browser that loses the response to a move may well send it again. The
 * server must recognise the repeat - the client supplies an idempotency key
 * for exactly this reason - and answer from its record rather than making a
 * second decision.
 *
 * This matters most when the two requests arrive *at the same time*: the
 * Durable Object is the single serialisation point (ADR-002), so the second
 * request has to find the first one's record rather than start a second
 * provider call. Two billable decisions for one move is the failure this
 * test exists to catch.
 *
 * The number of decisions is observed through the provider layer's own
 * telemetry (`event: "provider_call"`), which is written to `console.info`.
 * No seam is added to the production code.
 */

import { describe, expect, it } from 'vitest';

import {
  createGame,
  expectErrorBody,
  newIdempotencyKey,
  readGameStateOk,
  sessionOf,
  snapshotSession,
  submitMove,
} from '../integration/support/api.js';
import { sessionIdOf } from '../integration/support/session-token.js';
import { moveResponseSchema } from '@jevs-gambit/contracts';
import type { MoveResponse } from '@jevs-gambit/contracts';
import { withProviderTelemetry } from '../integration/support/telemetry.js';

/**
 * The substantive part of a move response.
 *
 * This is the game - where it stands, what was played and what the model
 * decided - as opposed to the credentials that were handed back with it.
 * The session token is compared by the session it names rather than by its
 * exact string, because the replayed response carries a freshly re-minted
 * token.
 */
function substantive(response: MoveResponse): {
  readonly ply: number;
  readonly fen: string;
  readonly turn: string;
  readonly history: readonly unknown[];
  readonly modelMove: unknown;
  readonly decision: unknown;
  readonly sessionId: string;
} {
  return {
    ply: response.ply,
    fen: response.fen,
    turn: response.turn,
    history: response.history,
    modelMove: response.modelMove,
    decision: response.decision,
    sessionId: sessionIdOf(response.sessionToken),
  };
}

describe('two identical requests at the same time', () => {
  it('makes exactly one provider decision, and both responses agree', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);
    const key = newIdempotencyKey();

    const attempt = await withProviderTelemetry(async () => {
      const [first, second] = await Promise.all([
        submitMove(session, { from: 'e2', to: 'e4' }, key),
        submitMove(session, { from: 'e2', to: 'e4' }, key),
      ]);
      return { first, second };
    });

    // Both requests were answered, and both were answered successfully.
    expect(attempt.value.first.status).toBe(200);
    expect(attempt.value.second.status).toBe(200);

    const first = moveResponseSchema.parse(attempt.value.first.body);
    const second = moveResponseSchema.parse(attempt.value.second.body);

    // Exactly one decision was taken. The count is the number of distinct
    // requests the provider was called under, so a telemetry line written
    // twice for one call is still one decision.
    const decisions =
      attempt.telemetry.providerRequestIds.length > 0
        ? attempt.telemetry.providerRequestIds.length
        : attempt.telemetry.providerCalls;
    expect(decisions).toBe(1);

    // The two responses agree, in every respect that matters. The session
    // token is compared by the session it names rather than by its exact
    // string: the server re-mints the token on every state change, so the
    // replayed response carries the current one.
    expect(second.ply).toBe(first.ply);
    expect(second.fen).toBe(first.fen);
    expect(second.turn).toBe(first.turn);
    expect(sessionIdOf(second.sessionToken)).toBe(sessionIdOf(first.sessionToken));
    expect(second.history.map((played) => played.id)).toEqual(
      first.history.map((played) => played.id),
    );
    expect(second.modelMove?.id).toBe(first.modelMove?.id);
    expect(second.decision?.selectedId).toBe(first.decision?.selectedId);

    // And the two bodies agree on every substantive field at once: the
    // position, the line, the model's move and the decision it made. The
    // session is compared by the identifier the token names rather than by
    // the token itself, because the replayed response carries a re-minted
    // token.
    expect(substantive(second)).toEqual(substantive(first));

    // The game advanced by exactly one human move and one model move.
    const state = await readGameStateOk({ ...session, sessionToken: first.sessionToken });
    expect(state.ply).toBe(2);
    expect(state.history.length).toBe(2);
  });
});

describe('the same request sent twice', () => {
  it('is answered from the record, not recomputed', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);
    const key = newIdempotencyKey();
    // The repeat is the same request, so it carries the same token the first
    // attempt carried.
    const repeat = snapshotSession(session);

    const attempt = await withProviderTelemetry(async () => {
      const first = await submitMove(session, { from: 'e2', to: 'e4' }, key);
      const second = await submitMove(repeat, { from: 'e2', to: 'e4' }, key);
      return { first, second };
    });

    expect(attempt.value.first.status).toBe(200);
    expect(attempt.value.second.status).toBe(200);

    const first = moveResponseSchema.parse(attempt.value.first.body);
    const second = moveResponseSchema.parse(attempt.value.second.body);

    // The repeat returned the original result.
    expect(second.ply).toBe(first.ply);
    expect(second.fen).toBe(first.fen);
    expect(second.history.map((played) => played.id)).toEqual(
      first.history.map((played) => played.id),
    );
    expect(second.modelMove?.id).toBe(first.modelMove?.id);
    expect(second.decision?.selectedId).toBe(first.decision?.selectedId);

    // The replayed token is a *current* one, so the client that lost the
    // first response can carry on.
    expect(sessionIdOf(second.sessionToken)).toBe(sessionIdOf(first.sessionToken));

    // And it did not make a second decision.
    const decisions =
      attempt.telemetry.providerRequestIds.length > 0
        ? attempt.telemetry.providerRequestIds.length
        : attempt.telemetry.providerCalls;
    expect(decisions).toBe(1);
  });

  it('does not let the same move be played twice under a new key', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);

    const first = await submitMove(session, { from: 'e2', to: 'e4' }, newIdempotencyKey());
    expect(first.status).toBe(200);

    // A different idempotency key is a different attempt, and the position
    // has moved on: e2e4 is not legal any more.
    const second = await submitMove(
      { ...session, sessionToken: moveResponseSchema.parse(first.body).sessionToken },
      { from: 'e2', to: 'e4' },
      newIdempotencyKey(),
    );
    expectErrorBody(second, 'illegal-move', 422);
  });
});
